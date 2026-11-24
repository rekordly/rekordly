package finance

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

func (h *Handler) RegisterEstimateRoutes(protected *gin.RouterGroup) {
	protected.POST("/estimates", h.createEstimate)
	protected.GET("/estimates", h.listEstimates)
	protected.GET("/estimates/:id", h.getEstimate)
	protected.PATCH("/estimates/:id", h.updateDraftEstimate)
	protected.PATCH("/estimates/:id/status", h.updateEstimateStatus)
	protected.POST("/estimates/:id/convert-to-invoice", h.convertEstimateToInvoice)
}

// @Summary Create an estimate/quotation
// @Tags estimates
// @Accept json
// @Produce json
// @Param request body CreateEstimateInput true "Estimate payload"
// @Success 201 {object} map[string]any
// @Router /api/v1/estimates [post]
func (h *Handler) createEstimate(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}

	var in CreateEstimateInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}

	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}

	detail, err := h.service.CreateEstimate(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, in)
	if err != nil {
		code := "CREATE_ESTIMATE_FAILED"
		status := http.StatusBadRequest
		if errors.Is(err, ErrForbiddenParty) {
			code = "FORBIDDEN_PARTY"
			status = http.StatusForbidden
		}
		c.JSON(status, gin.H{"error": gin.H{"code": code, "message": err.Error()}})
		return
	}

	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"estimate": detail}})
}

// @Summary Get estimate by ID
// @Tags estimates
// @Produce json
// @Param id path int true "Estimate ID"
// @Success 200 {object} map[string]any
// @Router /api/v1/estimates/{id} [get]
func (h *Handler) getEstimate(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.view", "sales.view")
	if !ok {
		return
	}

	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid estimate id"}})
		return
	}

	detail, err := h.service.GetEstimate(c.Request.Context(), wsCtx.WorkspaceID, id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "estimate not found"}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "GET_ESTIMATE_FAILED", "message": err.Error()}})
		return
	}

	views, err := withDocumentStatuses(c.Request.Context(), h.service.queries, wsCtx.WorkspaceID, "quote", []db.Estimate{detail.Estimate}, func(row db.Estimate) int64 { return row.ID }, statusEstimate)
	if err != nil {
		documentStatusError(c)
		return
	}
	response := struct {
		EstimateDetail
		Estimate estimateStatusView `json:"estimate"`
	}{detail, views[0]}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"estimate": response}})
}

// @Summary List estimates
// @Tags estimates
// @Produce json
// @Success 200 {object} map[string]any
// @Router /api/v1/estimates [get]
func (h *Handler) listEstimates(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.view", "sales.view")
	if !ok {
		return
	}

	limit := 50
	if l := c.Query("limit"); l != "" {
		if parsed, err := strconv.Atoi(l); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	var params db.ListEstimatesParams
	if limit > 100 {
		limit = 100
	}
	params.Limit = int32(limit)
	if id, _ := strconv.ParseInt(c.Query("customer_id"), 10, 64); id > 0 {
		params.CustomerID = pgtype.Int8{Int64: id, Valid: true}
	}
	if id, _ := strconv.ParseInt(c.Query("before_id"), 10, 64); id > 0 {
		params.BeforeID = pgtype.Int8{Int64: id, Valid: true}
	}

	if search := c.Query("search"); search != "" {
		params.Search = pgtype.Text{String: search, Valid: true}
	}
	if status := c.Query("status"); status != "" {
		params.Status = pgtype.Text{String: status, Valid: true}
	}

	estimates, err := h.service.ListEstimates(c.Request.Context(), wsCtx.WorkspaceID, params)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LIST_ESTIMATES_FAILED", "message": err.Error()}})
		return
	}

	views, err := withDocumentStatuses(c.Request.Context(), h.service.queries, wsCtx.WorkspaceID, "quote", estimates, func(row db.Estimate) int64 { return row.ID }, statusEstimate)
	if err != nil {
		documentStatusError(c)
		return
	}
	data := gin.H{"estimates": views}
	if c.Query("summary") == "true" {
		summary, err := h.service.queries.GetQuotationStatusSummary(c.Request.Context(), wsCtx.WorkspaceID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ESTIMATE_SUMMARY_FAILED", "message": "Could not load quotation totals"}})
			return
		}
		data["summary"] = summary
	}
	c.JSON(http.StatusOK, gin.H{"data": data})
}

type UpdateEstimateStatusInput struct {
	Status string `json:"status" binding:"required"`
}

// @Summary Update estimate status
// @Tags estimates
// @Accept json
// @Produce json
// @Param id path int true "Estimate ID"
// @Param request body UpdateEstimateStatusInput true "Status payload"
// @Success 200 {object} map[string]any
// @Router /api/v1/estimates/{id}/status [patch]
func (h *Handler) updateEstimateStatus(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}

	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid estimate id"}})
		return
	}

	var in UpdateEstimateStatusInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}

	detail, err := h.service.UpdateEstimateStatus(c.Request.Context(), wsCtx.WorkspaceID, id, in.Status)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "UPDATE_STATUS_FAILED", "message": err.Error()}})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"estimate": detail}})
}

// @Summary Convert estimate to invoice
// @Tags estimates
// @Produce json
// @Param id path int true "Estimate ID"
// @Success 200 {object} map[string]any
// @Router /api/v1/estimates/{id}/convert-to-invoice [post]
func (h *Handler) convertEstimateToInvoice(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}

	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid estimate id"}})
		return
	}

	idempKey := c.GetHeader("Idempotency-Key")

	invoiceDetail, err := h.service.ConvertEstimateToInvoice(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, id, idempKey)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CONVERT_ESTIMATE_FAILED", "message": err.Error()}})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"invoice": invoiceDetail,
			"message": "Estimate successfully converted to invoice draft",
		},
	})
}

func (h *Handler) updateDraftEstimate(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}

	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid estimate id"}})
		return
	}

	var in UpdateDraftEstimateInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}

	detail, err := h.service.UpdateDraftEstimate(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, id, in)
	if err != nil {
		status := http.StatusBadRequest
		code := "UPDATE_ESTIMATE_FAILED"
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
			code = "NOT_FOUND"
		} else if errors.Is(err, ErrCannotEditNonDraftEstimate) {
			status = http.StatusConflict
			code = "CANNOT_EDIT_NON_DRAFT"
		}
		c.JSON(status, gin.H{"error": gin.H{"code": code, "message": err.Error()}})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": gin.H{"estimate": detail}})
}
