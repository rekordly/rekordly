package finance

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

func (h *Handler) RegisterPeopleRoutes(protected *gin.RouterGroup) {
	// Business: Staff & Payroll
	protected.GET("/staff", h.listStaffMembers)
	protected.POST("/staff", h.createStaffMember)
	protected.GET("/staff/:id", h.staffDetail)
	protected.PUT("/staff/:id/pay-setup", h.staffDetail)
	protected.PATCH("/staff/:id", h.updateStaffMember)
	protected.POST("/staff/:id/leave", h.markStaffMemberLeft)

	protected.GET("/pay-runs", h.listPayRuns)
	protected.POST("/pay-runs", h.createPayRun)
	protected.GET("/pay-runs/:id", h.getPayRun)
	protected.GET("/pay-runs/:id/bank-export", h.payRunBankExport)
	protected.PATCH("/pay-runs/:id/lines", h.updatePayRunLines)
	protected.POST("/pay-runs/:id/pay", h.payPayRun)
	protected.POST("/pay-runs/:id/void", h.voidPayRun)

	// Business: Contractors
	protected.GET("/contractor-payouts", h.listContractorPayouts)
	protected.POST("/contractor-payouts", h.createContractorPayout)
	protected.POST("/contractor-payouts/:id/void", h.voidContractorPayout)

	// Personal: Employers & Salary Slips
	protected.GET("/employers", h.listEmployers)
	protected.POST("/employers", h.createEmployer)
	protected.GET("/salary-setups", h.listSalarySetups)
	protected.GET("/salary-setup", h.salarySetup)
	protected.PUT("/salary-setup", h.salarySetup)
	protected.GET("/salary-deposits", h.salaryDepositMatches)
	protected.GET("/salary-slips", h.listSalarySlips)
	protected.POST("/salary-slips", h.createSalarySlip)

	// Personal: Gig Clients & Gigs
	protected.GET("/gig-clients", h.listGigClients)
	protected.POST("/gig-clients", h.createGigClient)
	protected.GET("/gigs", h.listGigs)
	protected.POST("/gigs", h.createGig)
	protected.PATCH("/gigs/:id", h.updateGig)
	protected.POST("/gigs/:id/mark-paid", h.markGigPaid)
}

func (h *Handler) listStaffMembers(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	staff, err := h.service.ListStaffMembers(c.Request.Context(), wsCtx.WorkspaceID, c.Query("status"), 100)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LIST_STAFF_FAILED", "message": err.Error()}})
		return
	}
	if raw := c.Query("effective_on"); raw != "" {
		date, err := time.Parse(time.DateOnly, raw)
		if err != nil {
			peopleResponse(c, "", nil, err)
			return
		}
		for i := range staff {
			staff[i].PaySetup, err = h.service.staffPaySetup(c.Request.Context(), staff[i].ID, date)
			if err != nil {
				peopleResponse(c, "", nil, err)
				return
			}
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"staff": staff}})
}

func (h *Handler) createStaffMember(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in CreateStaffMemberInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	rec, err := h.service.CreateStaffMember(c.Request.Context(), wsCtx.WorkspaceID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CREATE_STAFF_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"staff": rec}})
}

func (h *Handler) updateStaffMember(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid staff id"}})
		return
	}
	var in UpdateStaffMemberInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	rec, err := h.service.UpdateStaffMember(c.Request.Context(), wsCtx.WorkspaceID, id, in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "UPDATE_STAFF_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"staff": rec}})
}

func (h *Handler) markStaffMemberLeft(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid staff id"}})
		return
	}
	var body struct {
		EndDate string `json:"end_date"`
	}
	_ = c.ShouldBindJSON(&body)
	rec, err := h.service.MarkStaffMemberLeft(c.Request.Context(), wsCtx.WorkspaceID, id, body.EndDate)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "LEAVE_STAFF_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"staff": rec}})
}

func (h *Handler) listPayRuns(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	runs, err := h.service.ListPayRuns(c.Request.Context(), wsCtx.WorkspaceID, 50)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LIST_PAY_RUNS_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"pay_runs": runs}})
}

func (h *Handler) createPayRun(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in CreatePayRunInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	detail, err := h.service.CreatePayRun(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CREATE_PAY_RUN_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"pay_run": detail}})
}

func (h *Handler) getPayRun(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid pay run id"}})
		return
	}
	detail, err := h.service.GetPayRun(c.Request.Context(), wsCtx.WorkspaceID, id)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "pay run not found"}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "GET_PAY_RUN_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"pay_run": detail}})
}

func (h *Handler) updatePayRunLines(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid pay run id"}})
		return
	}
	var body struct {
		Lines          []PayRunLineInput `json:"lines" binding:"required"`
		PayDate        string            `json:"pay_date"`
		MoneyAccountID *int64            `json:"money_account_id"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	detail, err := h.service.updatePayRunDraft(c.Request.Context(), wsCtx.WorkspaceID, id, body.Lines, body.PayDate, body.MoneyAccountID)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		} else if errors.Is(err, ErrPayRunNotDraft) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "UPDATE_PAY_RUN_LINES_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"pay_run": detail}})
}

func (h *Handler) payPayRun(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid pay run id"}})
		return
	}
	var in PayPayRunInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	detail, err := h.service.PayPayRun(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, id, in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		} else if errors.Is(err, ErrPayRunNotDraft) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "PAY_PAY_RUN_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"pay_run": detail}})
}

func (h *Handler) voidPayRun(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid pay run id"}})
		return
	}
	var body struct {
		Reason string `json:"reason" binding:"required"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	detail, err := h.service.VoidPayRun(c.Request.Context(), wsCtx.WorkspaceID, id, body.Reason)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		} else if errors.Is(err, ErrPayRunNotPaid) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "VOID_PAY_RUN_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"pay_run": detail}})
}

func (h *Handler) listContractorPayouts(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	payouts, err := h.service.ListContractorPayouts(c.Request.Context(), wsCtx.WorkspaceID, 50)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LIST_CONTRACTOR_PAYOUTS_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"payouts": toContractorPayoutViews(payouts)}})
}

func (h *Handler) createContractorPayout(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in CreateContractorPayoutInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	rec, err := h.service.CreateContractorPayout(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CREATE_CONTRACTOR_PAYOUT_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"payout": toContractorPayoutView(rec)}})
}

func (h *Handler) voidContractorPayout(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid payout id"}})
		return
	}
	var body struct {
		Reason string `json:"reason" binding:"required"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	rec, err := h.service.VoidContractorPayout(c.Request.Context(), wsCtx.WorkspaceID, id, body.Reason)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "VOID_CONTRACTOR_PAYOUT_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"payout": toContractorPayoutView(rec)}})
}

func (h *Handler) listEmployers(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	items, err := h.service.ListEmployers(c.Request.Context(), wsCtx.WorkspaceID, 50)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LIST_EMPLOYERS_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"employers": toEmployerViews(items)}})
}

func (h *Handler) createEmployer(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in CreateEmployerInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	rec, err := h.service.CreateEmployer(c.Request.Context(), wsCtx.WorkspaceID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CREATE_EMPLOYER_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"employer": toEmployerView(rec)}})
}

func (h *Handler) listSalarySlips(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	items, err := h.service.ListSalarySlips(c.Request.Context(), wsCtx.WorkspaceID, 50)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LIST_SALARY_SLIPS_FAILED", "message": err.Error()}})
		return
	}
	views := toSalarySlipViews(items)
	for i := range views {
		err := h.service.pool.QueryRow(c.Request.Context(), `SELECT items,difference_reason FROM salary_slip_details WHERE salary_slip_id=$1`, views[i].ID).Scan(&views[i].Items, &views[i].DifferenceReason)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			peopleResponse(c, "", nil, err)
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"salary_slips": views}})
}

func (h *Handler) createSalarySlip(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in CreateSalarySlipInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	rec, err := h.service.CreateSalarySlip(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CREATE_SALARY_SLIP_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"salary_slip": toSalarySlipView(rec)}})
}

func (h *Handler) listGigClients(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	items, err := h.service.ListGigClients(c.Request.Context(), wsCtx.WorkspaceID, 50)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LIST_GIG_CLIENTS_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"gig_clients": items}})
}

func (h *Handler) createGigClient(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in CreateGigClientInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	rec, err := h.service.CreateGigClient(c.Request.Context(), wsCtx.WorkspaceID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CREATE_GIG_CLIENT_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"gig_client": rec}})
}

func (h *Handler) listGigs(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	items, err := h.service.ListGigs(c.Request.Context(), wsCtx.WorkspaceID, c.Query("status"), 50)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LIST_GIGS_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"gigs": toGigViews(items)}})
}

func (h *Handler) createGig(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	var in CreateGigInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}
	rec, err := h.service.CreateGig(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CREATE_GIG_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"gig": toGigView(rec)}})
}

func (h *Handler) updateGig(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid gig id"}})
		return
	}
	var in UpdateGigInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	rec, err := h.service.UpdateGig(c.Request.Context(), wsCtx.WorkspaceID, id, in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "UPDATE_GIG_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"gig": toGigView(rec)}})
}

func (h *Handler) markGigPaid(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid gig id"}})
		return
	}
	var in MarkGigPaidInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	rec, err := h.service.MarkGigPaid(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, id, in)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "MARK_GIG_PAID_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"gig": toGigView(rec)}})
}
