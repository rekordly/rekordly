package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

type InvitationSummary struct {
	WorkspaceName string
	RoleName      string
	Destination   string
	ExpiresAt     time.Time
}

func (service *Service) InspectInvitation(ctx context.Context, rawToken string) (InvitationSummary, error) {
	invitation, err := db.New(service.pool).GetInvitationByTokenDigestForUpdate(ctx, digest(rawToken))
	if err != nil || invitation.Status != "pending" || invitation.ExpiresAt.Time.Before(time.Now()) {
		return InvitationSummary{}, ErrInvalidProof
	}
	var summary InvitationSummary
	err = service.pool.QueryRow(ctx, `SELECT w.name, r.name FROM workspaces w JOIN roles r ON r.id = $2 WHERE w.id = $1`, invitation.WorkspaceID, invitation.RoleID).Scan(&summary.WorkspaceName, &summary.RoleName)
	if err != nil {
		return InvitationSummary{}, err
	}
	summary.Destination = maskEmail(invitation.DestinationNormalized)
	summary.ExpiresAt = invitation.ExpiresAt.Time
	return summary, nil
}

func (service *Service) RequestInvitationOTP(ctx context.Context, rawToken, clientKey string) error {
	invitation, err := db.New(service.pool).GetInvitationByTokenDigestForUpdate(ctx, digest(rawToken))
	if err != nil || invitation.Status != "pending" || invitation.ExpiresAt.Time.Before(time.Now()) {
		return nil
	}
	subject := service.subjectDigest("otp_request", invitation.DestinationNormalized, clientKey)
	queries := db.New(service.pool)
	if err := service.ensureNotBlocked(ctx, queries, subject, "otp_request"); err != nil {
		return err
	}
	_, _ = queries.RecordAuthRateLimitFailure(ctx, db.RecordAuthRateLimitFailureParams{SubjectDigest: subject, Action: "otp_request", WindowSeconds: 3600, MaxAttempts: 5, BlockSeconds: 3600})
	payload, _ := json.Marshal(authEmailJob{Email: invitation.DestinationNormalized, Purpose: "invitation"})
	_, err = queries.EnqueueAuthEmailJob(ctx, db.EnqueueAuthEmailJobParams{JobType: "send_auth_otp", AggregateID: base64.RawURLEncoding.EncodeToString(service.recipientDigest(invitation.DestinationNormalized)), Payload: payload})
	return err
}

func (service *Service) VerifyInvitationOTP(ctx context.Context, rawToken, code, device, userAgent string) (SessionProof, error) {
	if !otpPattern.MatchString(code) {
		return SessionProof{}, ErrInvalidProof
	}
	tx, err := service.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return SessionProof{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := db.New(tx)
	invitation, err := queries.GetInvitationByTokenDigestForUpdate(ctx, digest(rawToken))
	if err != nil || invitation.Status != "pending" || invitation.ExpiresAt.Time.Before(time.Now()) {
		return SessionProof{}, ErrInvalidProof
	}
	challenge, err := queries.GetLatestOTPChallengeForUpdate(ctx, db.GetLatestOTPChallengeForUpdateParams{RecipientDigest: service.recipientDigest(invitation.DestinationNormalized), Purpose: "invitation"})
	if err != nil || challenge.ExpiresAt.Time.Before(time.Now()) || challenge.ConsumedAt.Valid || challenge.InvalidatedAt.Valid {
		return SessionProof{}, ErrInvalidProof
	}
	expected := service.otpDigest(invitation.DestinationNormalized, "invitation", challenge.Generation, code)
	if subtle.ConstantTimeCompare(expected, challenge.CodeDigest) != 1 {
		_, _ = queries.IncrementOTPAttempts(ctx, challenge.ID)
		_ = tx.Commit(ctx)
		return SessionProof{}, ErrInvalidProof
	}
	if _, err := queries.ConsumeExactOTPChallenge(ctx, challenge.ID); err != nil {
		return SessionProof{}, ErrInvalidProof
	}
	userID, isNew, err := service.resolveVerifiedEmailUser(ctx, queries, invitation.DestinationNormalized)
	if err != nil {
		return SessionProof{}, err
	}
	hasPassword, err := queries.UserHasActivePassword(ctx, userID)
	if err != nil {
		return SessionProof{}, err
	}
	kind := "full"
	if isNew || !hasPassword {
		kind = "pre_auth"
	}
	user, err := queries.GetUserByID(ctx, userID)
	if err != nil {
		return SessionProof{}, err
	}
	proof, err := service.createSession(ctx, queries, userID, kind, user.OnboardingStatus, device, userAgent, "")
	if err != nil {
		return SessionProof{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return SessionProof{}, err
	}
	return proof, nil
}

func (service *Service) AcceptInvitation(ctx context.Context, rawSession, csrfToken, rawInvitation string) error {
	var seatLimit int64
	var billedWorkspaceID, billedRoleID int64
	if service.invitationSeatLimit != nil {
		// Resolve billing before taking locks or borrowing a second pool
		// connection from inside the membership transaction.
		queries := db.New(service.pool)
		session, err := queries.GetActiveFullSessionByDigest(ctx, digest(rawSession))
		if err != nil || subtle.ConstantTimeCompare(session.CsrfDigest, digest(csrfToken)) != 1 {
			return ErrInvalidProof
		}
		var roleCode string
		err = service.pool.QueryRow(ctx, `SELECT invitation.workspace_id, invitation.role_id, role.code
			FROM invitations invitation
			JOIN roles role ON role.id = invitation.role_id
			JOIN auth_identities identity ON identity.user_id = $2 AND identity.provider = 'email'
				AND identity.status = 'active' AND identity.normalized_identifier = invitation.destination_normalized
			WHERE invitation.token_digest = $1 AND invitation.status = 'pending' AND invitation.expires_at > now()`,
			digest(rawInvitation), session.UserID).Scan(&billedWorkspaceID, &billedRoleID, &roleCode)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if err == nil {
			seatLimit, err = service.invitationSeatLimit(ctx, billedWorkspaceID, roleCode)
			if err != nil {
				return err
			}
		}
	}
	tx, err := service.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	queries := db.New(tx)
	session, err := queries.GetActiveFullSessionByDigest(ctx, digest(rawSession))
	if err != nil || subtle.ConstantTimeCompare(session.CsrfDigest, digest(csrfToken)) != 1 {
		return ErrInvalidProof
	}
	invitation, err := queries.GetInvitationByTokenDigestForUpdate(ctx, digest(rawInvitation))
	if err != nil {
		return ErrInvalidProof
	}
	if invitation.Status == "accepted" && invitation.AcceptedByUserID.Valid && invitation.AcceptedByUserID.Int64 == session.UserID {
		return nil
	}
	if invitation.Status != "pending" || invitation.ExpiresAt.Time.Before(time.Now()) {
		return ErrInvalidProof
	}
	identity, err := queries.GetActiveEmailForUser(ctx, session.UserID)
	if err != nil || identity.NormalizedIdentifier.String != invitation.DestinationNormalized {
		return ErrInvalidProof
	}
	authorized, err := queries.InviterHasActiveMembership(ctx, db.InviterHasActiveMembershipParams{WorkspaceID: invitation.WorkspaceID, UserID: invitation.InvitedByUserID})
	if err != nil || !authorized {
		return ErrInvalidProof
	}
	roleAllowed, err := queries.InvitationRoleIsAllowed(ctx, db.InvitationRoleIsAllowedParams{ID: invitation.RoleID, WorkspaceID: pgtype.Int8{Int64: invitation.WorkspaceID, Valid: true}})
	if err != nil || !roleAllowed {
		return ErrInvalidProof
	}
	// Serialize seat allocation across different invites for this workspace.
	if _, err := tx.Exec(ctx, `SELECT id FROM workspaces WHERE id = $1 FOR UPDATE`, invitation.WorkspaceID); err != nil {
		return err
	}
	var hasCapacity bool
	if service.invitationSeatLimit == nil {
		hasCapacity, err = queries.InvitationHasSeatCapacity(ctx, db.InvitationHasSeatCapacityParams{
			RoleID: invitation.RoleID, WorkspaceID: invitation.WorkspaceID,
		})
	} else {
		if billedWorkspaceID != invitation.WorkspaceID || billedRoleID != invitation.RoleID {
			return ErrInvalidProof
		}
		if seatLimit < 0 {
			hasCapacity = true
		} else {
			// Active non-owner memberships pooled across all active businesses of this owner
			// must be strictly less than seatLimit (this pending invitation is converting to active).
			err = tx.QueryRow(ctx, `
				SELECT count(*) < $2
				FROM memberships member
				JOIN workspaces w ON w.id = member.workspace_id
				WHERE w.owner_user_id = (SELECT owner_user_id FROM workspaces WHERE id = $1)
				  AND w.kind = 'business' AND w.status = 'active'
				  AND member.status = 'active' AND NOT member.is_owner`,
				invitation.WorkspaceID, seatLimit).Scan(&hasCapacity)
		}
	}
	if err != nil {
		return err
	}
	if !hasCapacity {
		return fmt.Errorf("%w: All %d login seats are in use. Add seats or remove a member.", ErrSeatLimitReached, seatLimit)
	}
	createdMem, err := queries.CreateMembership(ctx, db.CreateMembershipParams{WorkspaceID: invitation.WorkspaceID, UserID: session.UserID, RoleID: invitation.RoleID, IsOwner: false, OutletScope: invitation.OutletScope})
	var membershipID int64
	if err != nil {
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != "23505" {
			return err
		}
		existing, existingErr := queries.GetActiveMembership(ctx, db.GetActiveMembershipParams{WorkspaceID: invitation.WorkspaceID, UserID: session.UserID})
		if existingErr != nil {
			return err
		}
		membershipID = existing.ID
	} else {
		membershipID = createdMem.ID
	}
	if _, err := queries.AcceptInvitation(ctx, db.AcceptInvitationParams{ID: invitation.ID, AcceptedByUserID: pgtype.Int8{Int64: session.UserID, Valid: true}}); err != nil {
		return err
	}
	// Link payroll staff_members record if this invitation was created from a staff member.
	if invitation.StaffMemberID.Valid && membershipID > 0 {
		if _, err := tx.Exec(ctx, `
			UPDATE staff_members
			SET membership_id = $1, updated_at = now()
			WHERE id = $2 AND workspace_id = $3`,
			membershipID, invitation.StaffMemberID.Int64, invitation.WorkspaceID); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func maskEmail(value string) string {
	parts := strings.SplitN(value, "@", 2)
	if len(parts) != 2 || len(parts[0]) == 0 {
		return "***"
	}
	return parts[0][:1] + "***@" + parts[1]
}

type CreatedInvitationResult struct {
	ID        int64     `json:"id"`
	InviteURL string    `json:"invite_url"`
	Token     string    `json:"token"`
	RoleCode  string    `json:"role_code"`
	RoleName  string    `json:"role_name"`
	ExpiresAt time.Time `json:"expires_at"`
}

func (service *Service) CreateWorkspaceInvitation(
	ctx context.Context,
	sessionToken, csrfToken string,
	workspaceID int64,
	email, roleCode string,
	outletScope map[string]any,
) (CreatedInvitationResult, error) {
	return service.CreateWorkspaceInvitationWithStaff(ctx, sessionToken, csrfToken, workspaceID, email, roleCode, outletScope, nil)
}

func (service *Service) CreateWorkspaceInvitationWithStaff(
	ctx context.Context,
	sessionToken, csrfToken string,
	workspaceID int64,
	email, roleCode string,
	outletScope map[string]any,
	staffMemberID *int64,
) (CreatedInvitationResult, error) {
	session, err := db.New(service.pool).GetActiveFullSessionByDigest(ctx, digest(sessionToken))
	if err != nil || subtle.ConstantTimeCompare(session.CsrfDigest, digest(csrfToken)) != 1 {
		return CreatedInvitationResult{}, ErrInvalidProof
	}

	normalizedEmail := strings.ToLower(strings.TrimSpace(email))
	if normalizedEmail == "" || !strings.Contains(normalizedEmail, "@") {
		return CreatedInvitationResult{}, errors.New("valid email address is required")
	}

	rCode := strings.ToLower(strings.TrimSpace(roleCode))
	if rCode == "" {
		rCode = "staff"
	}
	if rCode == "owner" {
		return CreatedInvitationResult{}, errors.New("cannot invite directly as owner")
	}

	// Resolve effective billing seat limit before opening the serializing transaction.
	var seatLimit int64 = -1
	enforceBillingSeats := service.invitationSeatLimit != nil
	if enforceBillingSeats {
		seatLimit, err = service.invitationSeatLimit(ctx, workspaceID, rCode)
		if err != nil {
			return CreatedInvitationResult{}, err
		}
	}

	tx, err := service.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return CreatedInvitationResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Verify caller is owner, admin, or holds settings.manage / members.manage in this workspace.
	var allowed bool
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM memberships m
			JOIN roles r ON r.id = m.role_id
			LEFT JOIN role_permissions rp ON rp.role_id = r.id
			WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active'
			  AND (m.is_owner OR r.code = 'admin' OR rp.permission_code IN ('*', 'settings.manage', 'members.manage'))
		)`, workspaceID, session.UserID).Scan(&allowed)
	if err != nil || !allowed {
		return CreatedInvitationResult{}, ErrInvalidProof
	}

	// Serialize seat allocation across concurrent invites for this owner's businesses.
	var ownerUserID int64
	if err := tx.QueryRow(ctx, `SELECT owner_user_id FROM workspaces WHERE id = $1 FOR UPDATE`, workspaceID).Scan(&ownerUserID); err != nil {
		return CreatedInvitationResult{}, err
	}

	// Enforce pooled login seat capacity across all active businesses owned by ownerUserID:
	// active non-owner memberships + pending non-expired invitations.
	if enforceBillingSeats && seatLimit >= 0 {
		var inUse int64
		err = tx.QueryRow(ctx, `
			SELECT (
				SELECT COUNT(*) FROM memberships m
				JOIN workspaces w ON w.id = m.workspace_id
				WHERE w.owner_user_id = $1 AND w.kind = 'business' AND w.status = 'active'
				  AND m.status = 'active' AND NOT m.is_owner
			) + (
				SELECT COUNT(*) FROM invitations inv
				JOIN workspaces w ON w.id = inv.workspace_id
				WHERE w.owner_user_id = $1 AND w.kind = 'business' AND w.status = 'active'
				  AND inv.status = 'pending' AND inv.expires_at > now()
			)`, ownerUserID).Scan(&inUse)
		if err != nil {
			return CreatedInvitationResult{}, err
		}
		if inUse >= seatLimit {
			return CreatedInvitationResult{}, fmt.Errorf("%w: All %d login seats are in use. Add seats or remove a member.", ErrSeatLimitReached, seatLimit)
		}
	}

	// Validate optional staff_member_id belongs to this workspace and is active.
	var staffParam pgtype.Int8
	if staffMemberID != nil && *staffMemberID > 0 {
		var staffActive bool
		if err := tx.QueryRow(ctx, `
			SELECT status = 'active' FROM staff_members
			WHERE id = $1 AND workspace_id = $2`, *staffMemberID, workspaceID).Scan(&staffActive); err != nil || !staffActive {
			return CreatedInvitationResult{}, errors.New("staff member not found or inactive in this workspace")
		}
		staffParam = pgtype.Int8{Int64: *staffMemberID, Valid: true}
	}

	rName := strings.ToUpper(rCode[:1]) + rCode[1:]
	if def, ok := RoleTemplateDefinitions()[rCode]; ok {
		rName = def.Name
	} else if rCode == "staff" {
		rName = "Staff"
	}

	var roleID int64
	err = tx.QueryRow(ctx, `SELECT id, name FROM roles WHERE (workspace_id = $1 OR is_system = true) AND code = $2 ORDER BY is_system ASC LIMIT 1`, workspaceID, rCode).Scan(&roleID, &rName)
	if errors.Is(err, pgx.ErrNoRows) {
		if err := tx.QueryRow(ctx, `INSERT INTO roles (workspace_id, code, name) VALUES ($1, $2, $3) RETURNING id`, workspaceID, rCode, rName).Scan(&roleID); err != nil {
			return CreatedInvitationResult{}, err
		}
		for _, pCode := range defaultPermissionsForRoleCode(rCode) {
			_, _ = tx.Exec(ctx, `INSERT INTO role_permissions (role_id, permission_code) VALUES ($1, $2) ON CONFLICT DO NOTHING`, roleID, pCode)
		}
	} else if err != nil {
		return CreatedInvitationResult{}, err
	}

	tokenBytes := make([]byte, 24)
	if _, err := rand.Read(tokenBytes); err != nil {
		return CreatedInvitationResult{}, err
	}
	rawToken := base64.RawURLEncoding.EncodeToString(tokenBytes)
	expiresAt := time.Now().Add(7 * 24 * time.Hour)

	scopeBytes := []byte(`{}`)
	if len(outletScope) > 0 {
		if b, mErr := json.Marshal(outletScope); mErr == nil {
			scopeBytes = b
		}
	}

	var invID int64
	err = tx.QueryRow(ctx, `
		INSERT INTO invitations (
			workspace_id, invited_by_user_id, role_id,
			destination_normalized, destination_digest, token_digest,
			outlet_scope, status, expires_at, staff_member_id
		) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, $9)
		RETURNING id
	`, workspaceID, session.UserID, roleID, normalizedEmail, service.recipientDigest(normalizedEmail), digest(rawToken), scopeBytes, expiresAt, staffParam).Scan(&invID)
	if err != nil {
		return CreatedInvitationResult{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return CreatedInvitationResult{}, err
	}

	return CreatedInvitationResult{
		ID:        invID,
		InviteURL: fmt.Sprintf("/invitations/%s", rawToken),
		Token:     rawToken,
		RoleCode:  rCode,
		RoleName:  rName,
		ExpiresAt: expiresAt,
	}, nil
}

func (service *Service) RevokeWorkspaceInvitation(ctx context.Context, sessionToken, csrfToken string, workspaceID, invitationID int64) error {
	session, err := db.New(service.pool).GetActiveFullSessionByDigest(ctx, digest(sessionToken))
	if err != nil || subtle.ConstantTimeCompare(session.CsrfDigest, digest(csrfToken)) != 1 {
		return ErrInvalidProof
	}
	var isOwner bool
	var callerRole string
	err = service.pool.QueryRow(ctx, `
		SELECT m.is_owner, r.code
		FROM memberships m
		JOIN roles r ON r.id = m.role_id
		WHERE m.workspace_id = $1 AND m.user_id = $2 AND m.status = 'active'
	`, workspaceID, session.UserID).Scan(&isOwner, &callerRole)
	if err != nil || (!isOwner && callerRole != "admin") {
		return ErrInvalidProof
	}
	_, err = service.pool.Exec(ctx, `
		UPDATE invitations
		SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND workspace_id = $2 AND status = 'pending'
	`, invitationID, workspaceID)
	return err
}
