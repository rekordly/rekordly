package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/rekordly/rekordly-api/internal/db"
)

type PayItem struct {
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Amount string `json:"amount"`
}

type PaySetup struct {
	EffectiveOn     string    `json:"effective_on,omitempty"`
	BasePay         string    `json:"base_pay"`
	WithholdPAYE    bool      `json:"withhold_paye"`
	PAYE            string    `json:"paye"`
	Items           []PayItem `json:"items"`
	EmployerName    string    `json:"employer_name,omitempty"`
	MoneyAccountID  int64     `json:"money_account_id,omitempty"`
	Pension         string    `json:"pension,omitempty"`
	NHF             string    `json:"nhf,omitempty"`
	OtherDeductions string    `json:"other_deductions,omitempty"`
}

const (
	staffPayItemLimit = 50
	// Allow all 50 existing items plus the three legacy fixed deductions.
	salaryPayItemLimit = staffPayItemLimit + 3
)

func payItemTotals(items []PayItem, exponent, limit int) (earnings, deductions int64, err error) {
	if len(items) > limit {
		return 0, 0, fmt.Errorf("use at most %d pay items", limit)
	}
	for _, item := range items {
		if strings.TrimSpace(item.Name) == "" || len(item.Name) > 150 {
			return 0, 0, errors.New("enter a name for every pay item")
		}
		amount, err := parseMinorOrMajor(0, item.Amount, exponent)
		if err != nil || amount <= 0 {
			return 0, 0, errors.New("each pay item needs a positive amount")
		}
		switch item.Kind {
		case "earning":
			if amount > math.MaxInt64-earnings {
				return 0, 0, ErrPayRunInvalidAmounts
			}
			earnings += amount
		case "deduction":
			if amount > math.MaxInt64-deductions {
				return 0, 0, ErrPayRunInvalidAmounts
			}
			deductions += amount
		default:
			return 0, 0, errors.New("invalid pay item type")
		}
	}
	return earnings, deductions, nil
}

func (p PaySetup) validate(exponent int, requireTakeHome bool) error {
	limit := staffPayItemLimit
	if requireTakeHome {
		limit = salaryPayItemLimit
	}
	earnings, deductions, err := payItemTotals(p.Items, exponent, limit)
	if err != nil {
		return err
	}
	base, err := parseMinorOrMajor(0, p.BasePay, exponent)
	if err != nil || base > math.MaxInt64-earnings {
		return ErrPayRunInvalidAmounts
	}
	amounts := []string{p.Pension, p.NHF, p.OtherDeductions}
	if p.WithholdPAYE {
		if strings.TrimSpace(p.PAYE) == "" {
			return errors.New("enter the PAYE amount")
		}
		amounts = append(amounts, p.PAYE)
	}
	for _, field := range amounts {
		amount, err := parseMinorOrMajor(0, field, exponent)
		if err != nil || amount > math.MaxInt64-deductions {
			return ErrPayRunInvalidAmounts
		}
		deductions += amount
	}
	if deductions > base+earnings {
		return ErrPayRunInvalidAmounts
	}
	if requireTakeHome && deductions == base+earnings {
		return errors.New("usual net salary must be greater than zero")
	}
	return nil
}

func saveStaffPaySetup(ctx context.Context, tx pgx.Tx, staff db.StaffMember, setup PaySetup) error {
	date, err := time.Parse(time.DateOnly, setup.EffectiveOn)
	if err != nil {
		return errors.New("choose an effective date")
	}
	if err := setup.validate(int(staff.CurrencyExponent), false); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO staff_pay_setups (staff_member_id, effective_on, setup) VALUES ($1,$2,$3)
 ON CONFLICT (staff_member_id,effective_on) DO UPDATE SET setup=excluded.setup`, staff.ID, date, setup)
	return err
}

func (s *Service) staffPaySetup(ctx context.Context, staffID int64, date time.Time) (*PaySetup, error) {
	var setup PaySetup
	err := s.pool.QueryRow(ctx, `SELECT setup FROM staff_pay_setups WHERE staff_member_id=$1 AND effective_on <= $2 ORDER BY effective_on DESC LIMIT 1`, staffID, date).Scan(&setup)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &setup, err
}

func peopleResponse(c *gin.Context, key string, data any, err error) {
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, ErrNotFound) || errors.Is(err, pgx.ErrNoRows) {
			status = http.StatusNotFound
		}
		c.JSON(status, gin.H{"error": gin.H{"code": "PAYROLL_REQUEST_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{key: data}})
}

func (h *Handler) staffDetail(c *gin.Context) {
	permission := "money.view"
	if c.Request.Method == http.MethodPut {
		permission = "money.create"
	}
	ws, ok := businessPermission(c, permission)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	ctx := c.Request.Context()
	staff, err := h.service.queries.GetStaffMemberByID(ctx, db.GetStaffMemberByIDParams{ID: id, WorkspaceID: ws.WorkspaceID})
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	if c.Request.Method == http.MethodPut {
		var setup PaySetup
		err := c.ShouldBindJSON(&setup)
		if err == nil {
			var tx pgx.Tx
			tx, err = h.service.pool.Begin(ctx)
			if err == nil {
				defer tx.Rollback(ctx)
				err = saveStaffPaySetup(ctx, tx, staff, setup)
				if err == nil {
					err = tx.Commit(ctx)
				}
			}
		}
		peopleResponse(c, "setup", setup, err)
		return
	}
	setups, err := h.service.pool.Query(ctx, `SELECT setup FROM staff_pay_setups WHERE staff_member_id=$1 ORDER BY effective_on DESC`, id)
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	history, err := pgx.CollectRows(setups, pgx.RowTo[PaySetup])
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	runs, err := h.service.pool.Query(ctx, `SELECT r.id, r.pay_date::text, r.status, r.currency, l.net_pay_minor::text
 FROM pay_runs r JOIN pay_run_lines l ON l.pay_run_id=r.id AND l.workspace_id=r.workspace_id
 WHERE r.workspace_id=$1 AND l.staff_member_id=$2 ORDER BY r.pay_date DESC, r.id DESC LIMIT 100`, ws.WorkspaceID, id)
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	type payment struct {
		ID       int64  `json:"id"`
		Date     string `json:"date"`
		Status   string `json:"status"`
		Currency string `json:"currency"`
		Net      string `json:"net_minor"`
	}
	payments, err := pgx.CollectRows(runs, pgx.RowToStructByPos[payment])
	peopleResponse(c, "detail", gin.H{"staff": toStaffMemberView(staff), "setups": history, "payments": payments}, err)
}

func (h *Handler) salarySetup(c *gin.Context) {
	permission := "money.view"
	if c.Request.Method == http.MethodPut {
		permission = "money.create"
	}
	ws, ok := requirePermission(c, permission)
	if !ok {
		return
	}
	if ws.Kind != "personal" {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	ctx := c.Request.Context()
	if c.Request.Method == http.MethodGet {
		setup, err := h.service.queries.GetLatestSalarySetup(ctx, ws.WorkspaceID)
		if errors.Is(err, pgx.ErrNoRows) {
			peopleResponse(c, "setup", nil, nil)
			return
		}
		peopleResponse(c, "setup", json.RawMessage(setup), err)
		return
	}
	var setup PaySetup
	if err := c.ShouldBindJSON(&setup); err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	acc, err := h.service.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: setup.MoneyAccountID, WorkspaceID: ws.WorkspaceID})
	if err == nil {
		err = setup.validate(CurrencyExponent(acc.Currency), true)
	}
	setup.EmployerName = strings.TrimSpace(setup.EmployerName)
	if err == nil && setup.EmployerName == "" {
		err = errors.New("enter your employer")
	}
	if err == nil {
		err = saveSalarySetup(ctx, h.service.queries, ws.WorkspaceID, setup)
	}
	peopleResponse(c, "setup", setup, err)
}

func saveSalarySetup(ctx context.Context, q *db.Queries, workspaceID int64, setup PaySetup) error {
	data, err := json.Marshal(setup)
	if err != nil {
		return err
	}
	return q.UpsertSalarySetup(ctx, db.UpsertSalarySetupParams{WorkspaceID: workspaceID, Setup: data})
}

func (h *Handler) listSalarySetups(c *gin.Context) {
	ws, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	if ws.Kind != "personal" {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	rows, err := h.service.queries.ListSalarySetups(c.Request.Context(), db.ListSalarySetupsParams{
		WorkspaceID: ws.WorkspaceID,
		AfterKey:    c.Query("after_key"),
	})
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	const pageSize = 100
	var nextKey string
	if len(rows) > pageSize {
		rows = rows[:pageSize]
		nextKey = rows[len(rows)-1].EmployerKey.String
	}
	type savedSetup struct {
		Key   string          `json:"key"`
		Setup json.RawMessage `json:"setup"`
	}
	setups := make([]savedSetup, 0, len(rows))
	for _, row := range rows {
		setups = append(setups, savedSetup{Key: row.EmployerKey.String, Setup: json.RawMessage(row.Setup)})
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"setups": setups, "next_key": nextKey}})
}

func (h *Handler) payRunBankExport(c *gin.Context) {
	ws, ok := businessPermission(c, "money.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	ctx := c.Request.Context()
	rows, err := h.service.pool.Query(ctx, `SELECT l.staff_name, coalesce(s.bank_name,''), coalesce(s.bank_account_number,''),
 coalesce(s.bank_account_name,''), l.net_pay_minor::text, r.currency
 FROM pay_runs r JOIN pay_run_lines l ON l.pay_run_id=r.id AND l.workspace_id=r.workspace_id
 JOIN staff_members s ON s.id=l.staff_member_id AND s.workspace_id=r.workspace_id
 WHERE r.workspace_id=$1 AND r.id=$2 AND r.status='draft' AND l.net_pay_minor>0 ORDER BY l.id`, ws.WorkspaceID, id)
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	type bankRow struct {
		Name          string `json:"name"`
		Bank          string `json:"bank"`
		AccountNumber string `json:"account_number"`
		AccountName   string `json:"account_name"`
		Net           string `json:"net_minor"`
		Currency      string `json:"currency"`
	}
	data, err := pgx.CollectRows(rows, pgx.RowToStructByPos[bankRow])
	c.Header("Cache-Control", "no-store")
	peopleResponse(c, "rows", data, err)
}

func (h *Handler) salaryDepositMatches(c *gin.Context) {
	ws, ok := requirePermission(c, "money.create")
	if !ok {
		return
	}
	if ws.Kind != "personal" {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	account, err := strconv.ParseInt(c.Query("account_id"), 10, 64)
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	amount, err := strconv.ParseInt(c.Query("amount_minor"), 10, 64)
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	date, err := time.Parse(time.DateOnly, c.Query("date"))
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	rows, err := h.service.pool.Query(c.Request.Context(), `SELECT m.id, m.purpose, coalesce(m.reference,'')
 FROM money_transactions m WHERE m.workspace_id=$1 AND m.money_account_id=$2 AND m.amount_minor=$3
 AND m.effective_date=$4 AND m.status='posted' AND m.direction='money_in' AND NOT m.is_void
 AND NOT EXISTS(SELECT 1 FROM salary_slips s WHERE s.workspace_id=m.workspace_id AND s.money_transaction_id=m.id)
 ORDER BY m.id DESC LIMIT 100`, ws.WorkspaceID, account, amount, date)
	if err != nil {
		peopleResponse(c, "", nil, err)
		return
	}
	type deposit struct {
		ID        int64  `json:"id"`
		Purpose   string `json:"purpose"`
		Reference string `json:"reference"`
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[deposit])
	peopleResponse(c, "deposits", list, err)
}
