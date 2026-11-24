package finance

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/db"
)

func (h *Handler) RegisterJobRoutes(protected *gin.RouterGroup) {
	protected.POST("/jobs", h.createJob)
	protected.GET("/jobs", h.listJobs)
	protected.GET("/jobs/:id", h.getServiceJob)
	protected.GET("/jobs/:id/cost-candidates", h.listJobCostCandidates)
	protected.PATCH("/jobs/:id", h.updateJob)
	protected.POST("/estimates/:id/start-job", h.startJobFromEstimate)
	protected.POST("/jobs/:id/deposits", h.recordJobDeposit)
	protected.POST("/invoices/:id/apply-job-deposit", h.applyJobDepositToInvoice)
	protected.POST("/jobs/:id/costs", h.linkJobCost)
	protected.DELETE("/jobs/:id/costs/:linkId", h.unlinkJobCost)
}

func (h *Handler) createJob(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}
	var in CreateJobInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	detail, err := h.service.CreateJob(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CREATE_JOB_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"job": detail}})
}

func (h *Handler) listJobs(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.view", "sales.view")
	if !ok {
		return
	}
	var customerID, beforeID int64
	if raw := c.Query("customer_id"); raw != "" {
		customerID, _ = strconv.ParseInt(raw, 10, 64)
	}
	if raw := c.Query("before_id"); raw != "" {
		beforeID, _ = strconv.ParseInt(raw, 10, 64)
	}
	limit := int32(50)
	if raw := c.Query("limit"); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 32); err == nil && parsed > 0 {
			limit = int32(parsed)
		}
	}
	jobs, err := h.service.ListJobs(c.Request.Context(), wsCtx.WorkspaceID, c.Query("status"), c.Query("search"), customerID, beforeID, limit)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "LIST_JOBS_FAILED", "message": err.Error()}})
		return
	}
	data := gin.H{"jobs": jobs}
	if c.Query("summary") == "true" {
		summary, err := h.service.queries.GetJobsSummary(c.Request.Context(), wsCtx.WorkspaceID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "JOB_SUMMARY_FAILED", "message": "Could not load job totals"}})
			return
		}
		data["summary"] = summary
	}
	c.JSON(http.StatusOK, gin.H{"data": data})
}

func (h *Handler) getServiceJob(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.view", "sales.view")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid job id"}})
		return
	}
	detail, err := h.service.GetServiceJob(c.Request.Context(), wsCtx.WorkspaceID, id)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "job not found"}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "GET_JOB_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"job": detail}})
}

func (h *Handler) updateJob(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid job id"}})
		return
	}
	var in UpdateJobInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	detail, err := h.service.UpdateJob(c.Request.Context(), wsCtx.WorkspaceID, id, in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "UPDATE_JOB_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"job": detail}})
}

func (h *Handler) startJobFromEstimate(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}
	estID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid estimate id"}})
		return
	}
	detail, err := h.service.StartJobFromEstimate(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, estID, c.GetHeader("Idempotency-Key"))
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "START_JOB_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"job": detail}})
}

func (h *Handler) recordJobDeposit(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "payments.create")
	if !ok {
		return
	}
	jobID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid job id"}})
		return
	}
	var in RecordJobDepositInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	dep, err := h.service.RecordJobDeposit(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, jobID, in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "RECORD_JOB_DEPOSIT_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"deposit": dep}})
}

func (h *Handler) applyJobDepositToInvoice(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "payments.create")
	if !ok {
		return
	}
	invoiceID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid invoice id"}})
		return
	}
	var in ApplyJobDepositInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	detail, err := h.service.ApplyJobDepositToInvoice(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, invoiceID, in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		} else if errors.Is(err, ErrDepositExceedsRemaining) || errors.Is(err, ErrDepositExceedsInvoiceDue) || errors.Is(err, ErrCannotApplyToDraftOrVoid) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "APPLY_JOB_DEPOSIT_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"invoice": toJobInvoiceDetailView(detail)}})
}

func (h *Handler) linkJobCost(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}
	jobID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid job id"}})
		return
	}
	var in LinkJobCostInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if !canAccessJobCost(wsCtx, in.SourceType) {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "You do not have access to this cost"}})
		return
	}
	link, err := h.service.LinkJobCost(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, jobID, in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		} else if errors.Is(err, ErrCostAlreadyLinked) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "LINK_JOB_COST_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"cost_link": link}})
}

func (h *Handler) unlinkJobCost(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}
	jobID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid job id"}})
		return
	}
	linkID, err := strconv.ParseInt(c.Param("linkId"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid link id"}})
		return
	}
	if err := h.service.UnlinkJobCost(c.Request.Context(), wsCtx.WorkspaceID, jobID, linkID); err != nil {
		if errors.Is(err, ErrNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "cost link not found"}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "UNLINK_JOB_COST_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"deleted": true}})
}

func canAccessJobCost(workspace WorkspaceContext, kind string) bool {
	switch kind {
	case "purchase", "supplier_bill":
		return workspace.HasPermission("purchases.view") || workspace.HasPermission("purchases.create") || workspace.HasPermission("purchases.create_bill")
	case "money_transaction", "contractor_payout":
		return workspace.HasPermission("money.view") || workspace.HasPermission("money.create")
	default:
		return false
	}
}

func (h *Handler) listJobCostCandidates(c *gin.Context) {
	workspace, ok := requirePermission(c, "invoices.create", "sales.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Choose a job"}})
		return
	}
	kind := c.Query("kind")
	if !canAccessJobCost(workspace, kind) {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "You do not have access to these costs"}})
		return
	}
	rows, err := h.service.queries.ListJobCostCandidates(c.Request.Context(), db.ListJobCostCandidatesParams{WorkspaceID: workspace.WorkspaceID, ID: id, Kind: kind, Search: c.Query("search")})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "JOB_COSTS_FAILED", "message": "Could not load costs"}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"costs": rows}})
}
