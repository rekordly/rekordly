package finance

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

func (h *Handler) RegisterRecurringBillRoutes(protected *gin.RouterGroup) {
	protected.GET("/subscriptions", h.listRecurringBills)
	protected.POST("/subscriptions", h.createRecurringBill)
	protected.GET("/subscriptions/:id", h.getRecurringBill)
	protected.PATCH("/subscriptions/:id", h.updateRecurringBill)
	protected.POST("/subscriptions/:id/pay", h.settleRecurringBill(false))
	protected.POST("/subscriptions/:id/skip", h.settleRecurringBill(true))
}

func recurringBillError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, ErrPlanLimitReached):
		writeBlueprint13Error(c, err)
	case errors.Is(err, ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Could not find this bill."}})
	case errors.Is(err, ErrForbiddenAccount), errors.Is(err, ErrForbiddenCategory):
		personalFinanceError(c, err)
	case errors.Is(err, ErrDuplicateIdempotent), errors.Is(err, errRecurringBillDue),
		errors.Is(err, errRecurringBillState), errors.Is(err, errRecurringBillEdit), errors.Is(err, ErrAccountArchived):
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": "BILL_CONFLICT", "message": err.Error()}})
	case errors.Is(err, errRecurringBillInput), errors.Is(err, errRecurringBillKey), errors.Is(err, ErrAccountCurrencyMismatch):
		personalFinanceError(c, err)
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "BILL_REQUEST_FAILED", "message": "Could not complete the bill request."}})
	}
}

func recurringBillID(c *gin.Context) (int64, bool) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Choose a bill."}})
		return 0, false
	}
	return id, true
}

func recurringBillCursor(c *gin.Context) (int64, bool) {
	before, err := strconv.ParseInt(c.DefaultQuery("before_id", "0"), 10, 64)
	if err != nil || before < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_PAGE", "message": "Choose a valid page."}})
		return 0, false
	}
	return before, true
}

func (h *Handler) listRecurringBills(c *gin.Context) {
	ws, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	before, ok := recurringBillCursor(c)
	if !ok {
		return
	}
	limit, err := strconv.ParseInt(c.DefaultQuery("limit", "25"), 10, 32)
	if err != nil || limit < 1 || limit > 100 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_PAGE", "message": "Choose a valid page size."}})
		return
	}
	result, err := h.service.ListRecurringBills(c.Request.Context(), ws.WorkspaceID, before, int32(limit))
	if err != nil {
		recurringBillError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": result})
}

func (h *Handler) getRecurringBill(c *gin.Context) {
	ws, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	id, ok := recurringBillID(c)
	if !ok {
		return
	}
	before, ok := recurringBillCursor(c)
	if !ok {
		return
	}
	detail, err := h.service.GetRecurringBillDetail(c.Request.Context(), ws.WorkspaceID, id, before)
	if err != nil {
		recurringBillError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": detail})
}

func (h *Handler) createRecurringBill(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in RecurringBillInput
	if err := c.ShouldBindJSON(&in); err != nil {
		recurringBillError(c, errRecurringBillInput)
		return
	}
	key := c.GetHeader("Idempotency-Key")
	if key == "" {
		key = in.IdempotencyKey
	}
	bill, err := h.service.CreateRecurringBill(c.Request.Context(), ws.WorkspaceID, ws.UserID, key, in)
	if err != nil {
		recurringBillError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": recurringBillRow{RecurringBill: bill, AmountMinor: bill.AmountMinor}})
}

func (h *Handler) updateRecurringBill(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, ok := recurringBillID(c)
	if !ok {
		return
	}
	var in RecurringBillInput
	if err := c.ShouldBindJSON(&in); err != nil {
		recurringBillError(c, errRecurringBillInput)
		return
	}
	bill, err := h.service.UpdateRecurringBill(c.Request.Context(), ws.WorkspaceID, id, in)
	if err != nil {
		recurringBillError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": recurringBillRow{RecurringBill: bill, AmountMinor: bill.AmountMinor}})
}

func (h *Handler) settleRecurringBill(skip bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		ws, ok := requirePermission(c, "money.create")
		if !ok {
			return
		}
		id, ok := recurringBillID(c)
		if !ok {
			return
		}
		var in SettleRecurringBillInput
		if err := c.ShouldBindJSON(&in); err != nil {
			recurringBillError(c, errRecurringBillInput)
			return
		}
		key := c.GetHeader("Idempotency-Key")
		if key == "" {
			key = in.IdempotencyKey
		}
		payment, err := h.service.SettleRecurringBill(c.Request.Context(), ws.WorkspaceID, ws.UserID, id, key, skip, in)
		if err != nil {
			recurringBillError(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"data": recurringPayment(payment)})
	}
}
