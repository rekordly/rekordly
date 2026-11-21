package finance

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

func (h *Handler) RegisterPosRoutes(protected *gin.RouterGroup) {
	protected.POST("/pos/sessions/open", h.openPosSession)
	protected.GET("/pos/sessions/current", h.getCurrentPosSession)
	protected.GET("/pos/sessions/:id", h.getPosSession)
	protected.POST("/pos/sessions/:id/close", h.closePosSession)
	protected.GET("/pos/catalogue", h.listPosCatalogue)
	protected.POST("/pos/sales", h.createPosSale)
	protected.GET("/pos/sales/:id/receipt", h.getPosReceipt)
	protected.GET("/sales/:id/returnable", h.getSaleReturnable)
}

func posError(c *gin.Context, err error, fallbackCode string) {
	status := http.StatusBadRequest
	code := fallbackCode
	switch {
	case errors.Is(err, ErrNotFound), errors.Is(err, ErrPosSessionNotFound):
		status, code = http.StatusNotFound, "NOT_FOUND"
	case errors.Is(err, ErrForbiddenAccount):
		status, code = http.StatusForbidden, "FORBIDDEN_ACCOUNT"
		err = errors.New("that money account is not in this business")
	case errors.Is(err, ErrForbiddenParty):
		status, code = http.StatusForbidden, "FORBIDDEN_PARTY"
		err = errors.New("that customer is not in this business")
	case errors.Is(err, ErrPosNotYourTill):
		status, code = http.StatusForbidden, "NOT_YOUR_TILL"
	case errors.Is(err, ErrPosSessionClosed):
		status, code = http.StatusConflict, "TILL_CLOSED"
	case errors.Is(err, ErrInsufficientStock):
		status, code = http.StatusConflict, "INSUFFICIENT_STOCK"
	}
	c.JSON(status, gin.H{"error": gin.H{"code": code, "message": err.Error()}})
}

func posIDParam(c *gin.Context, name string) (int64, bool) {
	id, err := strconv.ParseInt(c.Param(name), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "That link is not valid"}})
		return 0, false
	}
	return id, true
}

func outletForbidden(c *gin.Context) {
	c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN_OUTLET", "message": "You do not have access to this outlet"}})
}

// @Summary Open a till
// @Tags pos
// @Accept json
// @Produce json
// @Param request body OpenPosSessionInput true "Outlet and opening cash"
// @Success 201 {object} map[string]any
// @Router /api/v1/pos/sessions/open [post]
func (h *Handler) openPosSession(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.create")
	if !ok {
		return
	}
	var in OpenPosSessionInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "Choose the outlet for this till"}})
		return
	}
	if !wsCtx.IsOutletAllowed(in.OutletID) {
		outletForbidden(c)
		return
	}
	session, err := h.service.OpenPosSession(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, in)
	if err != nil {
		posError(c, err, "OPEN_TILL_FAILED")
		return
	}
	summary, err := h.service.GetPosSessionSummary(c.Request.Context(), wsCtx.WorkspaceID, session.ID)
	if err != nil {
		posError(c, err, "OPEN_TILL_FAILED")
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": summary})
}

// @Summary Get my open till
// @Tags pos
// @Produce json
// @Param outlet_id query int false "Outlet"
// @Success 200 {object} map[string]any
// @Router /api/v1/pos/sessions/current [get]
func (h *Handler) getCurrentPosSession(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.create")
	if !ok {
		return
	}
	var outletID int64
	if raw := c.Query("outlet_id"); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || parsed <= 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_OUTLET", "message": "Choose a valid outlet"}})
			return
		}
		outletID = parsed
	}
	if !wsCtx.IsOutletAllowed(outletID) {
		outletForbidden(c)
		return
	}
	summary, err := h.service.GetCurrentPosSession(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, outletID)
	if err != nil {
		posError(c, err, "TILL_FAILED")
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": summary})
}

// @Summary Till summary
// @Tags pos
// @Produce json
// @Param id path int true "Till ID"
// @Success 200 {object} map[string]any
// @Router /api/v1/pos/sessions/{id} [get]
func (h *Handler) getPosSession(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.view")
	if !ok {
		return
	}
	id, ok := posIDParam(c, "id")
	if !ok {
		return
	}
	summary, err := h.service.GetPosSessionSummary(c.Request.Context(), wsCtx.WorkspaceID, id)
	if err != nil {
		posError(c, err, "TILL_FAILED")
		return
	}
	if !wsCtx.IsOutletAllowed(summary.Session.OutletID) {
		outletForbidden(c)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": summary})
}

// @Summary Close a till with the cash counted
// @Tags pos
// @Accept json
// @Produce json
// @Param id path int true "Till ID"
// @Param request body ClosePosSessionInput true "Cash counted"
// @Success 200 {object} map[string]any
// @Router /api/v1/pos/sessions/{id}/close [post]
func (h *Handler) closePosSession(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.create")
	if !ok {
		return
	}
	id, ok := posIDParam(c, "id")
	if !ok {
		return
	}
	var in ClosePosSessionInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "Enter the cash counted"}})
		return
	}
	current, err := h.service.GetPosSessionSummary(c.Request.Context(), wsCtx.WorkspaceID, id)
	if err != nil {
		posError(c, err, "CLOSE_TILL_FAILED")
		return
	}
	if !wsCtx.IsOutletAllowed(current.Session.OutletID) {
		outletForbidden(c)
		return
	}
	// A cashier closes their own till; closing someone else's needs a manager.
	if current.Session.OpenedByUserID != wsCtx.UserID && !wsCtx.HasPermission("settings.manage") {
		posError(c, ErrPosNotYourTill, "CLOSE_TILL_FAILED")
		return
	}
	summary, err := h.service.ClosePosSession(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, id, in)
	if err != nil {
		posError(c, err, "CLOSE_TILL_FAILED")
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": summary})
}

// @Summary Counter catalogue with stock at an outlet
// @Tags pos
// @Produce json
// @Param outlet_id query int false "Outlet"
// @Param q query string false "Search name or SKU"
// @Param barcode query string false "Exact barcode or SKU"
// @Param collection_id query int false "Category"
// @Param before_id query int false "Cursor"
// @Param limit query int false "Page size (max 100)"
// @Success 200 {object} map[string]any
// @Router /api/v1/pos/catalogue [get]
func (h *Handler) listPosCatalogue(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.create")
	if !ok {
		return
	}
	var filter PosCatalogueFilter
	if err := c.ShouldBindQuery(&filter); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_FILTER", "message": "Check the search and try again"}})
		return
	}
	if !wsCtx.IsOutletAllowed(filter.OutletID) {
		outletForbidden(c)
		return
	}
	result, err := h.service.ListPosCatalogue(c.Request.Context(), wsCtx.WorkspaceID, filter)
	if err != nil {
		posError(c, err, "CATALOGUE_FAILED")
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": result})
}

// @Summary Ring up a counter sale
// @Tags pos
// @Accept json
// @Produce json
// @Param request body CreatePosSaleInput true "Counter sale"
// @Success 201 {object} map[string]any
// @Router /api/v1/pos/sales [post]
func (h *Handler) createPosSale(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.create")
	if !ok {
		return
	}
	var in CreatePosSaleInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "Open a till before selling"}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	session, err := h.service.GetPosSessionSummary(c.Request.Context(), wsCtx.WorkspaceID, in.SessionID)
	if err != nil {
		posError(c, err, "POS_SALE_FAILED")
		return
	}
	if !wsCtx.IsOutletAllowed(session.Session.OutletID) {
		outletForbidden(c)
		return
	}
	result, err := h.service.CreatePosSale(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, in)
	if err != nil {
		posError(c, err, "POS_SALE_FAILED")
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": result})
}

// @Summary Counter receipt for a sale
// @Tags pos
// @Produce json
// @Param id path int true "Sale ID"
// @Success 200 {object} map[string]any
// @Router /api/v1/pos/sales/{id}/receipt [get]
func (h *Handler) getPosReceipt(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.view")
	if !ok {
		return
	}
	id, ok := posIDParam(c, "id")
	if !ok {
		return
	}
	receipt, err := h.service.GetPosReceipt(c.Request.Context(), wsCtx.WorkspaceID, id)
	if err != nil {
		posError(c, err, "RECEIPT_FAILED")
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": receipt})
}

// @Summary What can still be returned from a sale
// @Tags sales
// @Produce json
// @Param id path int true "Sale ID"
// @Success 200 {object} map[string]any
// @Router /api/v1/sales/{id}/returnable [get]
func (h *Handler) getSaleReturnable(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.view")
	if !ok {
		return
	}
	id, ok := posIDParam(c, "id")
	if !ok {
		return
	}
	result, err := h.service.GetSaleReturnable(c.Request.Context(), wsCtx.WorkspaceID, id)
	if err != nil {
		posError(c, err, "RETURNABLE_FAILED")
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": result})
}
