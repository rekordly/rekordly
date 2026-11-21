package finance

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

// RegisterChargesTaxesRoutes: Settings → Charges and Settings → Taxes.
func (h *Handler) RegisterChargesTaxesRoutes(protected *gin.RouterGroup) {
	protected.GET("/settings/charge-presets", h.listChargePresets)
	protected.POST("/settings/charge-presets", h.createChargePreset)
	protected.PATCH("/settings/charge-presets/:id", h.updateChargePreset)

	protected.GET("/settings/taxes", h.listWorkspaceTaxes)
	protected.POST("/settings/taxes", h.createWorkspaceTax)
	protected.PATCH("/settings/taxes/:id", h.updateWorkspaceTax)
}

func chargesTaxesError(c *gin.Context, err error) {
	status, code := http.StatusBadRequest, "INVALID_REQUEST"
	switch {
	case errors.Is(err, ErrNotFound):
		status, code = http.StatusNotFound, "NOT_FOUND"
	case errors.Is(err, ErrForbiddenAccount):
		status, code = http.StatusForbidden, "FORBIDDEN_ACCOUNT"
		err = errors.New("that money account is not in this business")
	case errors.Is(err, ErrChargePresetInput), errors.Is(err, ErrTaxInput), errors.Is(err, ErrChargeInvalid):
		code = "VALIDATION_FAILED"
	}
	c.JSON(status, gin.H{"error": gin.H{"code": code, "message": err.Error()}})
}

func chargesTaxesPathID(c *gin.Context) (int64, bool) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "that id is not valid"}})
		return 0, false
	}
	return id, true
}

func (h *Handler) listChargePresets(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view", "money.create")
	if !ok {
		return
	}
	presets, err := h.service.ListChargePresets(c.Request.Context(), wsCtx.WorkspaceID)
	if err != nil {
		chargesTaxesError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"presets": presets}})
}

func (h *Handler) createChargePreset(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "settings.manage")
	if !ok {
		return
	}
	var in ChargePresetInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	preset, err := h.service.CreateChargePreset(c.Request.Context(), wsCtx.WorkspaceID, in)
	if err != nil {
		chargesTaxesError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"preset": preset}})
}

func (h *Handler) updateChargePreset(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "settings.manage")
	if !ok {
		return
	}
	id, ok := chargesTaxesPathID(c)
	if !ok {
		return
	}
	var in ChargePresetInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	preset, err := h.service.UpdateChargePreset(c.Request.Context(), wsCtx.WorkspaceID, id, in)
	if err != nil {
		chargesTaxesError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"preset": preset}})
}

func (h *Handler) listWorkspaceTaxes(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view", "sales.view", "reports.view_basic")
	if !ok {
		return
	}
	view, err := h.service.ListWorkspaceTaxes(c.Request.Context(), wsCtx.WorkspaceID)
	if err != nil {
		chargesTaxesError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": view})
}

func (h *Handler) createWorkspaceTax(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "settings.manage")
	if !ok {
		return
	}
	var in WorkspaceTaxInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	tax, err := h.service.CreateWorkspaceTax(c.Request.Context(), wsCtx.WorkspaceID, in)
	if err != nil {
		chargesTaxesError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"tax": tax}})
}

func (h *Handler) updateWorkspaceTax(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "settings.manage")
	if !ok {
		return
	}
	id, ok := chargesTaxesPathID(c)
	if !ok {
		return
	}
	var in WorkspaceTaxInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	tax, err := h.service.UpdateWorkspaceTax(c.Request.Context(), wsCtx.WorkspaceID, id, in)
	if err != nil {
		chargesTaxesError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"tax": tax}})
}
