package finance

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

func (h *Handler) RegisterBudgetPlanRoutes(protected *gin.RouterGroup) {
	protected.GET("/budgets/plans", h.listBudgetPlans)
	protected.POST("/budgets/plans", h.createBudgetPlan)
	protected.GET("/budgets/plans/:id", h.getBudgetPlan)
	protected.PATCH("/budgets/plans/:id", h.editBudgetPlan)
	protected.POST("/budgets/from-last-period", h.budgetPlanFromLastPeriod)
	protected.GET("/budgets/hint", h.getBudgetHint)
	protected.GET("/budgets/dashboard", h.getDashboardBudgetLines)
}

func budgetPlanError(c *gin.Context, err error) {
	var status int
	var code, message string
	switch {
	case errors.Is(err, ErrNotFound):
		status, code, message = http.StatusNotFound, "NOT_FOUND", "Could not find this budget plan."
	case errors.Is(err, ErrForbiddenCategory):
		status, code, message = http.StatusForbidden, "FORBIDDEN_CATEGORY", "Choose a category from this workspace."
	case errors.Is(err, ErrPlanLimitExceeded):
		status, code, message = http.StatusPaymentRequired, "PLAN_LIMIT_EXCEEDED", err.Error()
	case errors.Is(err, errBudgetPlanVersion), errors.Is(err, ErrDuplicateIdempotent):
		status, code, message = http.StatusConflict, "BUDGET_CONFLICT", err.Error()
	case errors.Is(err, ErrInvalidBudgetDates):
		status, code, message = http.StatusBadRequest, "INVALID_BUDGET_DATES", "Choose a valid start and end date."
	case errors.Is(err, ErrInvalidBudgetAmount):
		status, code, message = http.StatusBadRequest, "INVALID_BUDGET_AMOUNT", "Enter a valid amount for the budget."
	case errors.Is(err, errBudgetPlanInput), errors.Is(err, errBudgetPlanKey),
		errors.Is(err, errBudgetPlanOverflow), errors.Is(err, errBudgetPlanEmpty):
		status, code, message = http.StatusBadRequest, "INVALID_BUDGET_PLAN", err.Error()
	default:
		status, code, message = http.StatusInternalServerError, "BUDGET_PLAN_FAILED", "Could not complete the budget request."
	}
	c.JSON(status, gin.H{"error": gin.H{"code": code, "message": message}})
}

func (h *Handler) listBudgetPlans(c *gin.Context) {
	ws, ok := requirePermission(c, "money.view", "reports.view_basic")
	if !ok {
		return
	}
	before, err := strconv.ParseInt(c.DefaultQuery("before_id", "0"), 10, 64)
	if err != nil || before < 0 {
		budgetPlanError(c, errBudgetPlanInput)
		return
	}
	result, err := h.service.ListBudgetPlans(c.Request.Context(), ws.WorkspaceID, before)
	if err != nil {
		budgetPlanError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": result})
}

func (h *Handler) createBudgetPlan(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in BudgetPlanInput
	if err := c.ShouldBindJSON(&in); err != nil {
		budgetPlanError(c, errBudgetPlanInput)
		return
	}
	result, err := h.service.CreateBudgetPlan(c.Request.Context(), ws.WorkspaceID, ws.UserID, c.GetHeader("Idempotency-Key"), in)
	if err != nil {
		budgetPlanError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": result})
}

func (h *Handler) getBudgetPlan(c *gin.Context) {
	ws, ok := requirePermission(c, "money.view", "reports.view_basic")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		budgetPlanError(c, errBudgetPlanInput)
		return
	}
	result, err := h.service.GetBudgetPlan(c.Request.Context(), ws.WorkspaceID, id)
	if err != nil {
		budgetPlanError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": result})
}

func (h *Handler) editBudgetPlan(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		budgetPlanError(c, errBudgetPlanInput)
		return
	}
	var in BudgetPlanInput
	if err := c.ShouldBindJSON(&in); err != nil {
		budgetPlanError(c, errBudgetPlanInput)
		return
	}
	result, err := h.service.UpdateBudgetPlan(c.Request.Context(), ws.WorkspaceID, ws.UserID, id, in)
	if err != nil {
		budgetPlanError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": result})
}

func (h *Handler) budgetPlanFromLastPeriod(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in struct {
		Period         string `json:"period"`
		IdempotencyKey string `json:"idempotency_key"`
	}
	if c.Request.ContentLength != 0 {
		if err := c.ShouldBindJSON(&in); err != nil {
			budgetPlanError(c, errBudgetPlanInput)
			return
		}
	}
	key := c.GetHeader("Idempotency-Key")
	if key == "" {
		key = in.IdempotencyKey
	}
	result, err := h.service.BudgetPlanFromLastPeriod(c.Request.Context(), ws.WorkspaceID, ws.UserID, key, in.Period)
	if err != nil {
		budgetPlanError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": result})
}

func (h *Handler) getBudgetHint(c *gin.Context) {
	ws, ok := requirePermission(c, "money.view", "money.create")
	if !ok {
		return
	}
	category, err := strconv.ParseInt(c.DefaultQuery("category_id", "0"), 10, 64)
	if err != nil || category < 0 {
		budgetPlanError(c, errBudgetPlanInput)
		return
	}
	date, err := parseDateStrict(c.Query("date"))
	if err != nil {
		budgetPlanError(c, ErrInvalidBudgetDates)
		return
	}
	amount, err := strconv.ParseInt(c.DefaultQuery("amount_minor", "0"), 10, 64)
	if err != nil || amount < 0 {
		budgetPlanError(c, ErrInvalidBudgetAmount)
		return
	}
	result, err := h.service.GetBudgetHint(c.Request.Context(), ws.WorkspaceID, category, date, amount)
	if err != nil {
		budgetPlanError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": result})
}

func (h *Handler) getDashboardBudgetLines(c *gin.Context) {
	ws, ok := requirePermission(c, "money.view", "reports.view_basic")
	if !ok {
		return
	}
	lines, err := h.service.ListDashboardBudgetLines(c.Request.Context(), ws.WorkspaceID)
	if err != nil {
		budgetPlanError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": lines})
}
