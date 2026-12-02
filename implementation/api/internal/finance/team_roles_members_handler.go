package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

// knownPermissionCodes is the authoritative backend permission catalogue for custom and editable roles.
// Wildcard "*" is intentionally excluded and always rejected.
var knownPermissionCodes = map[string]bool{
	// Core UI permission groups (matches web/src/lib/role-permissions.ts)
	"money.view":              true,
	"money.create":            true,
	"money.void":              true,
	"reconcile.manage":        true,
	"sales.view":              true,
	"sales.create":            true,
	"invoices.view":           true,
	"invoices.create":         true,
	"purchases.view":          true,
	"purchases.create":        true,
	"contacts.view":           true,
	"contacts.manage":         true,
	"inventory.view_quantity": true,
	"reports.view_basic":      true,
	"reports.tax":             true,
	"settings.manage":         true,
	// Granular backend permissions
	"members.manage":                true,
	"transactions.create":           true,
	"purchases.request":             true,
	"purchases.approve_request":     true,
	"purchases.create_po":           true,
	"purchases.approve_po":          true,
	"purchases.issue_po":            true,
	"purchases.receive":             true,
	"purchases.receive_unplanned":   true,
	"purchases.create_bill":         true,
	"purchases.approve_bill":        true,
	"purchases.accept_variance":     true,
	"purchases.pay_supplier":        true,
	"purchases.manage_advance":      true,
	"purchases.return":              true,
	"purchases.close_po":            true,
	"storefront.view":               true,
	"storefront.manage_appearance":  true,
	"storefront.manage_catalogue":   true,
	"storefront.manage_checkout":    true,
	"storefront.publish":            true,
	"storefront.manage_domain":      true,
	"orders.view":                   true,
	"orders.review":                 true,
	"orders.confirm":                true,
	"orders.fulfil":                 true,
	"orders.cancel":                 true,
	"orders.export":                 true,
	"billing.view":                  true,
	"billing.manage_plan":           true,
	"billing.manage_payment_method": true,
	"ai.use":                        true,
	"imports.confirm":               true,
	"ledger.view":                   true,
	"periods.close":                 true,
}

var roleSlugRe = regexp.MustCompile(`[^a-z0-9]+`)

func slugifyRoleName(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = roleSlugRe.ReplaceAllString(s, "_")
	s = strings.Trim(s, "_")
	if len(s) > 48 {
		s = strings.Trim(s[:48], "_")
	}
	return s
}

func validatePermissionList(perms []string) ([]string, error) {
	seen := make(map[string]bool, len(perms))
	cleaned := make([]string, 0, len(perms))
	for _, raw := range perms {
		code := strings.TrimSpace(raw)
		if code == "" || code == "*" || !knownPermissionCodes[code] {
			return nil, fmt.Errorf("unknown or disallowed permission code: %q", raw)
		}
		if !seen[code] {
			seen[code] = true
			cleaned = append(cleaned, code)
		}
	}
	return cleaned, nil
}

func canManageTeam(wsCtx WorkspaceContext) bool {
	return wsCtx.IsOwner || wsCtx.HasPermission("settings.manage") || wsCtx.HasPermission("members.manage")
}

func (h *Handler) writeTeamAudit(ctx context.Context, workspaceID, actorUserID int64, eventType, subjectType, subjectID string, meta map[string]any) {
	b, _ := json.Marshal(meta)
	_, _ = h.service.pool.Exec(ctx, `
		INSERT INTO audit_events (workspace_id, actor_user_id, event_type, subject_type, subject_id, metadata)
		VALUES ($1, $2, $3, $4, $5, $6)`,
		workspaceID, actorUserID, eventType, subjectType, subjectID, b)
}

type workspaceRoleView struct {
	ID          int64    `json:"id"`
	WorkspaceID *int64   `json:"workspace_id"`
	Code        string   `json:"code"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	IsSystem    bool     `json:"is_system"`
	MemberCount int64    `json:"member_count"`
	Permissions []string `json:"permissions"`
}

func (h *Handler) loadRoleView(ctx context.Context, workspaceID, roleID int64) (workspaceRoleView, error) {
	var v workspaceRoleView
	var wsID pgtype.Int8
	err := h.service.pool.QueryRow(ctx, `
		SELECT r.id, r.workspace_id, r.code, r.name, r.description, r.is_system,
		       (SELECT COUNT(*)::bigint FROM memberships m WHERE m.workspace_id = $1 AND m.role_id = r.id AND m.status = 'active')
		FROM roles r
		WHERE r.id = $2`, workspaceID, roleID).
		Scan(&v.ID, &wsID, &v.Code, &v.Name, &v.Description, &v.IsSystem, &v.MemberCount)
	if err != nil {
		return workspaceRoleView{}, err
	}
	if wsID.Valid {
		id := wsID.Int64
		v.WorkspaceID = &id
	}
	perms, _ := h.service.queries.ListRolePermissions(ctx, roleID)
	if perms == nil {
		perms = []string{}
	}
	v.Permissions = perms
	return v, nil
}

func (h *Handler) createWorkspaceRole(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_WORKSPACE", "message": err.Error()}})
		return
	}
	if !canManageTeam(wsCtx) {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "Permission required to manage roles"}})
		return
	}

	var in struct {
		Name        string   `json:"name" binding:"required"`
		Description string   `json:"description"`
		Permissions []string `json:"permissions"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}

	name := strings.TrimSpace(in.Name)
	code := slugifyRoleName(name)
	if name == "" || code == "" || code == "owner" {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "INVALID_ROLE_NAME", "message": "Enter a valid role name"}})
		return
	}
	cleanedPerms, pErr := validatePermissionList(in.Permissions)
	if pErr != nil {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "INVALID_PERMISSION", "message": pErr.Error()}})
		return
	}

	tx, err := h.service.pool.Begin(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	defer tx.Rollback(c.Request.Context())

	var exists bool
	_ = tx.QueryRow(c.Request.Context(), `
		SELECT EXISTS (
			SELECT 1 FROM roles
			WHERE (workspace_id = $1 AND (code = $2 OR lower(name) = lower($3)))
			   OR (is_system = true AND code = $2)
		)`, wsCtx.WorkspaceID, code, name).Scan(&exists)
	if exists {
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": "ROLE_EXISTS", "message": "A role with this name already exists"}})
		return
	}

	var roleID int64
	if err := tx.QueryRow(c.Request.Context(), `
		INSERT INTO roles (workspace_id, code, name, description, is_system)
		VALUES ($1, $2, $3, $4, false)
		RETURNING id`, wsCtx.WorkspaceID, code, name, strings.TrimSpace(in.Description)).Scan(&roleID); err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": "ROLE_EXISTS", "message": "A role with this name already exists"}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CREATE_FAILED", "message": err.Error()}})
		return
	}

	for _, perm := range cleanedPerms {
		if _, err := tx.Exec(c.Request.Context(), `INSERT INTO role_permissions (role_id, permission_code) VALUES ($1, $2) ON CONFLICT DO NOTHING`, roleID, perm); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CREATE_FAILED", "message": err.Error()}})
			return
		}
	}

	if err := tx.Commit(c.Request.Context()); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CREATE_FAILED", "message": err.Error()}})
		return
	}

	h.writeTeamAudit(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, "role_created", "role", strconv.FormatInt(roleID, 10), map[string]any{
		"code": code, "name": name, "permissions": cleanedPerms,
	})

	view, err := h.loadRoleView(c.Request.Context(), wsCtx.WorkspaceID, roleID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"role": view}})
}

func (h *Handler) updateWorkspaceRole(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_WORKSPACE", "message": err.Error()}})
		return
	}
	if !canManageTeam(wsCtx) {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "Permission required to manage roles"}})
		return
	}
	roleID, err := strconv.ParseInt(c.Param("roleId"), 10, 64)
	if err != nil || roleID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Invalid role ID"}})
		return
	}

	var in struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}

	var curCode, curName, curDesc string
	var isSystem bool
	var wsID pgtype.Int8
	err = h.service.pool.QueryRow(c.Request.Context(), `
		SELECT code, name, description, is_system, workspace_id FROM roles WHERE id = $1`, roleID).
		Scan(&curCode, &curName, &curDesc, &isSystem, &wsID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Role not found"}})
		return
	}
	if isSystem {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "SYSTEM_ROLE_LOCKED", "message": "Built-in roles keep their name and cannot be renamed."}})
		return
	}
	if !wsID.Valid || wsID.Int64 != wsCtx.WorkspaceID {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Role not found"}})
		return
	}

	nextName := curName
	nextCode := curCode
	if in.Name != nil {
		trimmed := strings.TrimSpace(*in.Name)
		slug := slugifyRoleName(trimmed)
		if trimmed == "" || slug == "" || slug == "owner" {
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "INVALID_ROLE_NAME", "message": "Enter a valid role name"}})
			return
		}
		nextName = trimmed
		nextCode = slug
	}
	nextDesc := curDesc
	if in.Description != nil {
		nextDesc = strings.TrimSpace(*in.Description)
	}

	if _, err := h.service.pool.Exec(c.Request.Context(), `
		UPDATE roles SET name = $1, code = $2, description = $3, updated_at = now()
		WHERE id = $4 AND workspace_id = $5`, nextName, nextCode, nextDesc, roleID, wsCtx.WorkspaceID); err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": "ROLE_EXISTS", "message": "A role with this name already exists"}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "UPDATE_FAILED", "message": err.Error()}})
		return
	}

	h.writeTeamAudit(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, "role_updated", "role", strconv.FormatInt(roleID, 10), map[string]any{
		"name": nextName, "description": nextDesc,
	})

	view, err := h.loadRoleView(c.Request.Context(), wsCtx.WorkspaceID, roleID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"role": view}})
}

func (h *Handler) deleteWorkspaceRole(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_WORKSPACE", "message": err.Error()}})
		return
	}
	if !canManageTeam(wsCtx) {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "Permission required to manage roles"}})
		return
	}
	roleID, err := strconv.ParseInt(c.Param("roleId"), 10, 64)
	if err != nil || roleID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Invalid role ID"}})
		return
	}

	var isSystem bool
	var wsID pgtype.Int8
	var roleName string
	if err := h.service.pool.QueryRow(c.Request.Context(), `
		SELECT is_system, workspace_id, name FROM roles WHERE id = $1`, roleID).Scan(&isSystem, &wsID, &roleName); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Role not found"}})
		return
	}
	if isSystem {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "SYSTEM_ROLE_LOCKED", "message": "Built-in roles cannot be deleted."}})
		return
	}
	if !wsID.Valid || wsID.Int64 != wsCtx.WorkspaceID {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Role not found"}})
		return
	}

	var activeMembers, pendingInvites int64
	_ = h.service.pool.QueryRow(c.Request.Context(), `
		SELECT COUNT(*) FROM memberships WHERE workspace_id = $1 AND role_id = $2 AND status = 'active'`, wsCtx.WorkspaceID, roleID).Scan(&activeMembers)
	_ = h.service.pool.QueryRow(c.Request.Context(), `
		SELECT COUNT(*) FROM invitations WHERE workspace_id = $1 AND role_id = $2 AND status = 'pending'`, wsCtx.WorkspaceID, roleID).Scan(&pendingInvites)
	if activeMembers > 0 || pendingInvites > 0 {
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": "ROLE_IN_USE", "message": "Move active members and cancel pending invitations using this role before deleting it."}})
		return
	}

	tx, err := h.service.pool.Begin(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "DELETE_FAILED", "message": err.Error()}})
		return
	}
	defer tx.Rollback(c.Request.Context())

	// Re-point any historical non-pending invitations or removed memberships to a fallback role
	// so ON DELETE RESTRICT does not block deleting a role with 0 active members and 0 pending invites.
	var fallbackRoleID int64
	_ = tx.QueryRow(c.Request.Context(), `
		SELECT id FROM roles
		WHERE id <> $1 AND (workspace_id = $2 OR is_system = true)
		ORDER BY (code = 'staff') DESC, is_system DESC, id ASC
		LIMIT 1`, roleID, wsCtx.WorkspaceID).Scan(&fallbackRoleID)
	if fallbackRoleID > 0 {
		_, _ = tx.Exec(c.Request.Context(), `
			UPDATE invitations SET role_id = $1
			WHERE workspace_id = $2 AND role_id = $3 AND status <> 'pending'`, fallbackRoleID, wsCtx.WorkspaceID, roleID)
		_, _ = tx.Exec(c.Request.Context(), `
			UPDATE memberships SET role_id = $1
			WHERE workspace_id = $2 AND role_id = $3 AND status = 'removed'`, fallbackRoleID, wsCtx.WorkspaceID, roleID)
	}

	if _, err := tx.Exec(c.Request.Context(), `DELETE FROM roles WHERE id = $1 AND workspace_id = $2`, roleID, wsCtx.WorkspaceID); err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": "ROLE_IN_USE", "message": "Role is referenced by existing records and cannot be deleted."}})
		return
	}
	if err := tx.Commit(c.Request.Context()); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "DELETE_FAILED", "message": err.Error()}})
		return
	}

	h.writeTeamAudit(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, "role_deleted", "role", strconv.FormatInt(roleID, 10), map[string]any{
		"name": roleName,
	})
	c.Status(http.StatusNoContent)
}

func (h *Handler) updateMemberRole(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_WORKSPACE", "message": err.Error()}})
		return
	}
	if !canManageTeam(wsCtx) {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "Permission required to manage members"}})
		return
	}
	memberID, err := strconv.ParseInt(c.Param("memberId"), 10, 64)
	if err != nil || memberID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Invalid member ID"}})
		return
	}
	var in struct {
		RoleID int64 `json:"role_id" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.RoleID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "Valid role_id is required"}})
		return
	}

	var targetIsOwner bool
	var targetStatus string
	var prevRoleID int64
	err = h.service.pool.QueryRow(c.Request.Context(), `
		SELECT is_owner, status, role_id FROM memberships WHERE id = $1 AND workspace_id = $2`, memberID, wsCtx.WorkspaceID).
		Scan(&targetIsOwner, &targetStatus, &prevRoleID)
	if err != nil || targetStatus == "removed" {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Member not found"}})
		return
	}
	if targetIsOwner {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "CANNOT_MODIFY_OWNER", "message": "The workspace owner's role cannot be changed."}})
		return
	}

	var roleCode string
	var roleIsSystem bool
	var roleWS pgtype.Int8
	if err := h.service.pool.QueryRow(c.Request.Context(), `
		SELECT code, is_system, workspace_id FROM roles WHERE id = $1`, in.RoleID).Scan(&roleCode, &roleIsSystem, &roleWS); err != nil {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "INVALID_ROLE", "message": "Role not found"}})
		return
	}
	if roleCode == "owner" || (!roleIsSystem && (!roleWS.Valid || roleWS.Int64 != wsCtx.WorkspaceID)) {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "INVALID_ROLE", "message": "Choose a valid role for this workspace"}})
		return
	}

	if _, err := h.service.pool.Exec(c.Request.Context(), `
		UPDATE memberships SET role_id = $1, updated_at = now()
		WHERE id = $2 AND workspace_id = $3 AND status = 'active'`, in.RoleID, memberID, wsCtx.WorkspaceID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "UPDATE_FAILED", "message": err.Error()}})
		return
	}

	h.writeTeamAudit(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, "member_role_changed", "membership", strconv.FormatInt(memberID, 10), map[string]any{
		"previous_role_id": prevRoleID, "new_role_id": in.RoleID, "new_role_code": roleCode,
	})

	members, err := h.service.queries.ListWorkspaceMembers(c.Request.Context(), wsCtx.WorkspaceID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	for _, m := range members {
		if m.ID == memberID {
			h.service.notifyTeamMemberEvent(c.Request.Context(), wsCtx.WorkspaceID, m.UserID, "team.role_changed",
				"Your workspace role was updated",
				"Your role has been changed to "+m.RoleName+".",
				"team_role:"+strconv.FormatInt(memberID, 10)+":"+strconv.FormatInt(in.RoleID, 10))
			c.JSON(http.StatusOK, gin.H{"data": gin.H{"member": formatWorkspaceMember(m)}})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"member": gin.H{"id": memberID, "role_id": in.RoleID}}})
}

type workspaceMemberView struct {
	ID            int64              `json:"id"`
	WorkspaceID   int64              `json:"workspace_id"`
	UserID        int64              `json:"user_id"`
	RoleID        int64              `json:"role_id"`
	IsOwner       bool               `json:"is_owner"`
	OutletScope   []byte             `json:"outlet_scope"`
	Status        string             `json:"status"`
	JoinedAt      pgtype.Timestamptz `json:"joined_at"`
	DisplayName   pgtype.Text        `json:"display_name"`
	RoleCode      string             `json:"role_code"`
	RoleName      string             `json:"role_name"`
	Email         string             `json:"email"`
	StaffMemberID *int64             `json:"staff_member_id"`
}

func formatWorkspaceMember(m db.ListWorkspaceMembersRow) workspaceMemberView {
	var staffID *int64
	if m.StaffMemberID > 0 {
		v := m.StaffMemberID
		staffID = &v
	}
	return workspaceMemberView{
		ID:            m.ID,
		WorkspaceID:   m.WorkspaceID,
		UserID:        m.UserID,
		RoleID:        m.RoleID,
		IsOwner:       m.IsOwner,
		OutletScope:   m.OutletScope,
		Status:        m.Status,
		JoinedAt:      m.JoinedAt,
		DisplayName:   m.DisplayName,
		RoleCode:      m.RoleCode,
		RoleName:      m.RoleName,
		Email:         m.Email,
		StaffMemberID: staffID,
	}
}

func (h *Handler) removeWorkspaceMember(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_WORKSPACE", "message": err.Error()}})
		return
	}
	if !canManageTeam(wsCtx) {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "Permission required to manage members"}})
		return
	}
	memberID, err := strconv.ParseInt(c.Param("memberId"), 10, 64)
	if err != nil || memberID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Invalid member ID"}})
		return
	}

	var targetUserID int64
	var targetIsOwner bool
	var targetStatus string
	err = h.service.pool.QueryRow(c.Request.Context(), `
		SELECT user_id, is_owner, status FROM memberships WHERE id = $1 AND workspace_id = $2`, memberID, wsCtx.WorkspaceID).
		Scan(&targetUserID, &targetIsOwner, &targetStatus)
	if err != nil || targetStatus == "removed" {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Member not found"}})
		return
	}
	if targetIsOwner || targetUserID == wsCtx.UserID {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "CANNOT_REMOVE_MEMBER", "message": "The workspace owner cannot be removed."}})
		return
	}

	if _, err := h.service.pool.Exec(c.Request.Context(), `
		UPDATE memberships SET status = 'removed', updated_at = now()
		WHERE id = $1 AND workspace_id = $2 AND NOT is_owner`, memberID, wsCtx.WorkspaceID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "REMOVE_FAILED", "message": err.Error()}})
		return
	}

	h.writeTeamAudit(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, "member_removed", "membership", strconv.FormatInt(memberID, 10), map[string]any{
		"removed_user_id": targetUserID,
	})
	h.service.notifyTeamMemberEvent(c.Request.Context(), wsCtx.WorkspaceID, targetUserID, "team.member_removed",
		"Workspace access removed",
		"Your access to this workspace has been revoked by an administrator.",
		"team_removed:"+strconv.FormatInt(memberID, 10))
	c.Status(http.StatusNoContent)
}
