package finance

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

func (h *Handler) RegisterTargetRoutes(protected *gin.RouterGroup) {
	protected.GET("/targets", h.listTargets)
	protected.POST("/targets", h.createTarget)
	protected.PATCH("/targets/:id", h.updateTarget)
	protected.POST("/targets/:id/archive", h.archiveTarget)
}

func targetError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, errTargetWorkspace):
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "BUSINESS_SPACE_REQUIRED", "message": err.Error()}})
	case errors.Is(err, ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Could not find this target."}})
	case errors.Is(err, errTargetChanged):
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": "TARGET_CONFLICT", "message": err.Error()}})
	case errors.Is(err, errTargetInput):
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_TARGET", "message": err.Error()}})
	case errors.Is(err, ErrInvalidBudgetDates), errors.Is(err, errBudgetPlanKey), errors.Is(err, errBudgetPlanOverflow):
		budgetPlanError(c, err)
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "TARGET_REQUEST_FAILED", "message": "Could not complete the target request."}})
	}
}

func (h *Handler) listTargets(c *gin.Context) {
	ws, ok := requirePermission(c, "reports.view_basic", "money.view")
	if !ok {
		return
	}
	before, err := strconv.ParseInt(c.DefaultQuery("before_id", "0"), 10, 64)
	if err != nil || before < 0 {
		targetError(c, errTargetInput)
		return
	}
	page, err := h.service.ListBusinessTargets(c.Request.Context(), ws.WorkspaceID, before)
	if err != nil {
		targetError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": page})
}

func (h *Handler) createTarget(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in TargetInput
	if err := c.ShouldBindJSON(&in); err != nil {
		targetError(c, errTargetInput)
		return
	}
	target, err := h.service.CreateBusinessTarget(c.Request.Context(), ws.WorkspaceID, ws.UserID, c.GetHeader("Idempotency-Key"), in)
	if err != nil {
		targetError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": target})
}

func (h *Handler) updateTarget(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		targetError(c, errTargetInput)
		return
	}
	var in TargetInput
	if err := c.ShouldBindJSON(&in); err != nil {
		targetError(c, errTargetInput)
		return
	}
	target, err := h.service.UpdateBusinessTarget(c.Request.Context(), ws.WorkspaceID, id, in)
	if err != nil {
		targetError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": target})
}

func (h *Handler) archiveTarget(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		targetError(c, errTargetInput)
		return
	}
	var in struct {
		ExpectedVersion int32 `json:"expected_version"`
	}
	if c.Request.ContentLength != 0 {
		if err := c.ShouldBindJSON(&in); err != nil {
			targetError(c, errTargetInput)
			return
		}
	}
	target, err := h.service.ArchiveBusinessTarget(c.Request.Context(), ws.WorkspaceID, id, in.ExpectedVersion)
	if err != nil {
		targetError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": target})
}
