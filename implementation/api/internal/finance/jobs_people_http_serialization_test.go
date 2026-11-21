package finance_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

const (
	// 2^53 + 1 — exceeds JavaScript's Number.MAX_SAFE_INTEGER (9007199254740991)
	// and would lose precision to 9007199254740992 if serialized as a JSON number.
	unsafeJSMajor = "90071992547409.93"
	unsafeJSMinor = "9007199254740993"
)

func decodeJSONStrict(t *testing.T, body []byte) map[string]any {
	t.Helper()
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	var out map[string]any
	require.NoError(t, dec.Decode(&out), "invalid JSON: %s", string(body))
	return out
}

func assertJSONString(t *testing.T, obj map[string]any, field string, want ...string) {
	t.Helper()
	raw, ok := obj[field]
	require.True(t, ok, "missing field %q in %v", field, obj)
	s, isStr := raw.(string)
	require.True(t, isStr, "field %q must be JSON string, got %T (%v)", field, raw, raw)
	if len(want) > 0 {
		require.Equal(t, want[0], s, "field %q value mismatch", field)
	}
}

func assertJSONNumber(t *testing.T, obj map[string]any, field string) {
	t.Helper()
	raw, ok := obj[field]
	require.True(t, ok, "missing field %q in %v", field, obj)
	_, isNum := raw.(json.Number)
	require.True(t, isNum, "field %q must be JSON number, got %T (%v)", field, raw, raw)
}

func newJobsPeopleTestRouter(svc *finance.Service, wsID, userID int64) *gin.Engine {
	gin.SetMode(gin.TestMode)
	h := finance.NewHandler(svc, nil)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(finance.ContextWorkspaceKey, finance.WorkspaceContext{
			WorkspaceID: wsID,
			UserID:      userID,
			Kind:        "business",
			RoleCode:    "owner",
			Permissions: []string{
				"invoices.view", "invoices.create",
				"sales.view", "sales.create",
				"payments.create",
				"money.view", "money.create",
				"reports.view_basic", "reports.tax",
			},
		})
		c.Next()
	})
	v1 := r.Group("/api/v1")
	h.RegisterJobRoutes(v1)
	h.RegisterPeopleRoutes(v1)
	h.RegisterBudgetsTaxRoutes(v1)
	return r
}

func doJSONRequest(t *testing.T, r *gin.Engine, method, path string, payload any) *httptest.ResponseRecorder {
	t.Helper()
	var bodyReader *bytes.Reader
	if payload != nil {
		b, err := json.Marshal(payload)
		require.NoError(t, err)
		bodyReader = bytes.NewReader(b)
	} else {
		bodyReader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, bodyReader)
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestJobsHTTP_MoneyFieldsSerializeAsStringsBeyondJSSafeInteger(t *testing.T) {
	pool := testPool(t)
	wsID, userID := createTestWorkspace(t, pool, "jobs-json-str")
	svc := finance.NewService(pool)
	ctx := context.Background()

	acc, err := svc.CreateAccount(ctx, wsID, finance.CreateAccountInput{
		Name:        "Main Bank",
		AccountType: "bank",
		Currency:    "NGN",
	})
	require.NoError(t, err)

	cust, err := svc.CreateCounterparty(ctx, wsID, finance.CreateCounterpartyInput{
		Name:      "Enterprise Client",
		PartyType: "customer",
	})
	require.NoError(t, err)

	r := newJobsPeopleTestRouter(svc, wsID, userID)

	// 1. Create a job
	w := doJSONRequest(t, r, http.MethodPost, "/api/v1/jobs", map[string]any{
		"title":           "Industrial Plant Wiring",
		"customer_id":     cust.ID,
		"start_date":      "2026-11-15",
		"due_date":        "2026-11-30",
		"idempotency_key": "jobs-http-1",
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	jobResp := decodeJSONStrict(t, w.Body.Bytes())
	jobDetail := jobResp["data"].(map[string]any)["job"].(map[string]any)
	jobObj := jobDetail["job"].(map[string]any)
	assertJSONNumber(t, jobObj, "id")
	assertJSONNumber(t, jobObj, "workspace_id")
	jobID, err := jobObj["id"].(json.Number).Int64()
	require.NoError(t, err)

	// 2. Record deposit above JS MAX_SAFE_INTEGER via HTTP
	w = doJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/v1/jobs/%d/deposits", jobID), map[string]any{
		"amount":           unsafeJSMajor,
		"currency":         "NGN",
		"deposit_date":     "2026-11-15",
		"money_account_id": acc.ID,
		"idempotency_key":  "jobs-http-dep-1",
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	depResp := decodeJSONStrict(t, w.Body.Bytes())
	dep := depResp["data"].(map[string]any)["deposit"].(map[string]any)
	assertJSONNumber(t, dep, "id")
	assertJSONNumber(t, dep, "job_id")
	assertJSONNumber(t, dep, "currency_exponent")
	assertJSONString(t, dep, "amount_minor", unsafeJSMinor)
	assertJSONString(t, dep, "applied_minor", "0")

	// 3. Create an invoice attached to this job with:
	// - one item having a private cost_minor above JS MAX_SAFE_INTEGER
	// - one item having nil cost_minor (must serialize as JSON null)
	// - a tax line (populated tax_lines[])
	// - a direct payment (populated payments[] with legs, allocations, and ledger_lines)
	itemCost := int64(9007199254740993)
	createdInv, err := svc.CreateInvoice(ctx, wsID, userID, finance.CreateInvoiceInput{
		CustomerID: cust.ID,
		IssueDate:  "2026-11-16",
		DueDate:    "2026-11-30",
		Currency:   "NGN",
		Status:     "finalized",
		JobID:      jobID,
		Items: []finance.InvoiceItemInput{
			{
				Section:        finance.DocumentSectionWorkmanship,
				Description:    "Engineering",
				Quantity:       1,
				UnitPriceMinor: 9007199254740993,
				CostMinor:      &itemCost,
			},
			{
				Section:        finance.DocumentSectionWorkmanship,
				Description:    "Site inspection",
				Quantity:       1,
				UnitPriceMinor: 100000,
			},
		},
		TaxLines: []finance.TaxLineInput{
			{Name: "VAT", RateBps: 750},
		},
	})
	require.NoError(t, err)

	_, err = svc.CreatePayment(ctx, wsID, userID, finance.CreatePaymentInput{
		Direction:        "incoming",
		PaymentDate:      "2026-11-17",
		TotalAmountMinor: 50000,
		Currency:         "NGN",
		CounterpartyID:   &cust.ID,
		CounterpartyName: cust.Name,
		LinkedRecordType: "invoice",
		LinkedRecordID:   &createdInv.Invoice.ID,
		PaymentLegs: []finance.PaymentLegInput{
			{MoneyAccountID: acc.ID, AmountMinor: 50000},
		},
		IdempotencyKey: "jobs-http-inv-pmt-1",
	})
	require.NoError(t, err)

	// 4. Create an expense and link it as a job cost via HTTP
	expTx, err := svc.CreateTransaction(ctx, wsID, userID, finance.CreateTransactionInput{
		Direction:      "money_out",
		AmountMinor:    125000,
		Currency:       "NGN",
		EffectiveDate:  "2026-11-17",
		MoneyAccountID: acc.ID,
		Purpose:        "Materials",
		IdempotencyKey: "jobs-http-exp-1",
	})
	require.NoError(t, err)

	w = doJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/v1/jobs/%d/costs", jobID), map[string]any{
		"source_type": "money_transaction",
		"source_id":   expTx.Transaction.ID,
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	costResp := decodeJSONStrict(t, w.Body.Bytes())
	costLink := costResp["data"].(map[string]any)["cost_link"].(map[string]any)
	assertJSONNumber(t, costLink, "id")
	assertJSONNumber(t, costLink, "job_id")
	assertJSONNumber(t, costLink, "source_id")
	assertJSONString(t, costLink, "amount_minor", "125000")

	// 5. GET /api/v1/jobs/:id — verify embedded deposits, invoices, costs, and totals
	w = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/jobs/%d", jobID), nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	detailResp := decodeJSONStrict(t, w.Body.Bytes())
	detail := detailResp["data"].(map[string]any)["job"].(map[string]any)

	assertJSONString(t, detail, "deposits_received_minor", unsafeJSMinor)
	assertJSONString(t, detail, "deposits_applied_minor", "0")
	assertJSONString(t, detail, "deposits_left_minor", unsafeJSMinor)
	assertJSONString(t, detail, "invoiced_total_minor", fmt.Sprintf("%d", createdInv.Invoice.TotalAmountMinor))
	assertJSONString(t, detail, "invoiced_income_minor", fmt.Sprintf("%d", createdInv.Invoice.SubtotalMinor))
	assertJSONString(t, detail, "invoiced_paid_minor", "50000")
	assertJSONString(t, detail, "costs_total_minor", "125000")
	assertJSONString(t, detail, "profit_minor", fmt.Sprintf("%d", createdInv.Invoice.SubtotalMinor-125000))

	deposits := detail["deposits"].([]any)
	require.Len(t, deposits, 1)
	dep0 := deposits[0].(map[string]any)
	assertJSONString(t, dep0, "amount_minor", unsafeJSMinor)
	assertJSONString(t, dep0, "applied_minor", "0")
	assertJSONNumber(t, dep0, "id")

	invoices := detail["invoices"].([]any)
	require.Len(t, invoices, 1)
	inv0 := invoices[0].(map[string]any)
	assertJSONNumber(t, inv0, "id")
	assertJSONNumber(t, inv0, "currency_exponent")
	assertJSONString(t, inv0, "subtotal_minor", fmt.Sprintf("%d", createdInv.Invoice.SubtotalMinor))
	assertJSONString(t, inv0, "tax_amount_minor", fmt.Sprintf("%d", createdInv.Invoice.TaxAmountMinor))
	assertJSONString(t, inv0, "total_amount_minor", fmt.Sprintf("%d", createdInv.Invoice.TotalAmountMinor))
	assertJSONString(t, inv0, "paid_amount_minor", "50000")
	assertJSONString(t, inv0, "discount_minor", "0")
	assertJSONString(t, inv0, "delivery_fee_minor", "0")

	costs := detail["costs"].([]any)
	require.Len(t, costs, 1)
	cost0 := costs[0].(map[string]any)
	assertJSONNumber(t, cost0, "id")
	assertJSONString(t, cost0, "amount_minor", "125000")

	// 6. POST /api/v1/invoices/:id/apply-job-deposit — verify invoice, items (including nullable cost_minor),
	// tax_lines, and nested payments (payment, payment_legs, allocations, ledger_lines) serialize money as JSON strings.
	depID, err := dep0["id"].(json.Number).Int64()
	require.NoError(t, err)
	invID, err := inv0["id"].(json.Number).Int64()
	require.NoError(t, err)
	w = doJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/v1/invoices/%d/apply-job-deposit", invID), map[string]any{
		"job_deposit_id": depID,
		"amount":         unsafeJSMajor,
		"applied_date":   "2026-11-18",
	})
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	applyInvDetail := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["invoice"].(map[string]any)

	appliedInv := applyInvDetail["invoice"].(map[string]any)
	assertJSONNumber(t, appliedInv, "id")
	assertJSONNumber(t, appliedInv, "currency_exponent")
	assertJSONString(t, appliedInv, "subtotal_minor", fmt.Sprintf("%d", createdInv.Invoice.SubtotalMinor))
	assertJSONString(t, appliedInv, "tax_amount_minor", fmt.Sprintf("%d", createdInv.Invoice.TaxAmountMinor))
	assertJSONString(t, appliedInv, "total_amount_minor", fmt.Sprintf("%d", createdInv.Invoice.TotalAmountMinor))
	assertJSONString(t, appliedInv, "paid_amount_minor", "9007199254790993")
	assertJSONString(t, appliedInv, "discount_minor", "0")
	assertJSONString(t, appliedInv, "delivery_fee_minor", "0")

	appliedItems := applyInvDetail["items"].([]any)
	require.Len(t, appliedItems, 2)
	item0 := appliedItems[0].(map[string]any)
	assertJSONNumber(t, item0, "id")
	assertJSONString(t, item0, "unit_price_minor", unsafeJSMinor)
	assertJSONString(t, item0, "amount_minor", unsafeJSMinor)
	assertJSONString(t, item0, "discount_minor", "0")
	assertJSONString(t, item0, "cost_minor", unsafeJSMinor)

	item1 := appliedItems[1].(map[string]any)
	assertJSONNumber(t, item1, "id")
	assertJSONString(t, item1, "unit_price_minor", "100000")
	assertJSONString(t, item1, "amount_minor", "100000")
	assertJSONString(t, item1, "discount_minor", "0")
	rawCost1, hasCost1 := item1["cost_minor"]
	require.True(t, hasCost1, "cost_minor key must be present")
	require.Nil(t, rawCost1, "unset cost_minor must serialize as JSON null")

	taxLines := applyInvDetail["tax_lines"].([]any)
	require.Len(t, taxLines, 1)
	tl0 := taxLines[0].(map[string]any)
	assertJSONNumber(t, tl0, "id")
	assertJSONNumber(t, tl0, "rate_bps")
	assertJSONString(t, tl0, "amount_minor", fmt.Sprintf("%d", createdInv.Invoice.TaxAmountMinor))

	payments := applyInvDetail["payments"].([]any)
	require.Len(t, payments, 1)
	pmtDetail := payments[0].(map[string]any)
	pmtObj := pmtDetail["payment"].(map[string]any)
	assertJSONNumber(t, pmtObj, "id")
	assertJSONNumber(t, pmtObj, "currency_exponent")
	assertJSONString(t, pmtObj, "total_amount_minor", "50000")

	legs := pmtDetail["payment_legs"].([]any)
	require.Len(t, legs, 1)
	leg0 := legs[0].(map[string]any)
	assertJSONNumber(t, leg0, "id")
	assertJSONNumber(t, leg0, "money_account_id")
	assertJSONString(t, leg0, "amount_minor", "50000")

	if rawAllocs, ok := pmtDetail["allocations"]; ok && rawAllocs != nil {
		allocs := rawAllocs.([]any)
		for _, a := range allocs {
			aMap := a.(map[string]any)
			assertJSONNumber(t, aMap, "id")
			assertJSONString(t, aMap, "amount_minor")
		}
	}
	if rawLines, ok := pmtDetail["ledger_lines"]; ok && rawLines != nil {
		llines := rawLines.([]any)
		for _, ll := range llines {
			llMap := ll.(map[string]any)
			assertJSONNumber(t, llMap, "id")
			assertJSONString(t, llMap, "debit_minor")
			assertJSONString(t, llMap, "credit_minor")
		}
	}

	requireLedgerBalanced(t, pool, wsID)
}

func TestPeopleHTTP_MoneyFieldsSerializeAsStringsBeyondJSSafeInteger(t *testing.T) {
	pool := testPool(t)
	wsID, userID := createTestWorkspace(t, pool, "people-json-str")
	svc := finance.NewService(pool)
	ctx := context.Background()

	acc, err := svc.CreateAccount(ctx, wsID, finance.CreateAccountInput{
		Name:        "Payroll Bank",
		AccountType: "bank",
		Currency:    "NGN",
	})
	require.NoError(t, err)

	r := newJobsPeopleTestRouter(svc, wsID, userID)

	// 1. Staff member (POST + GET) with base_pay above JS safe integer
	w := doJSONRequest(t, r, http.MethodPost, "/api/v1/staff", map[string]any{
		"full_name":       "Chidi Eze",
		"role":            "Lead Engineer",
		"pay_type":        "monthly",
		"base_pay":        unsafeJSMajor,
		"currency":        "NGN",
		"idempotency_key": "people-http-staff-1",
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	staffResp := decodeJSONStrict(t, w.Body.Bytes())
	staffObj := staffResp["data"].(map[string]any)["staff"].(map[string]any)
	assertJSONNumber(t, staffObj, "id")
	assertJSONNumber(t, staffObj, "workspace_id")
	assertJSONNumber(t, staffObj, "currency_exponent")
	assertJSONString(t, staffObj, "base_pay_minor", unsafeJSMinor)
	staffID, err := staffObj["id"].(json.Number).Int64()
	require.NoError(t, err)

	w = doJSONRequest(t, r, http.MethodGet, "/api/v1/staff", nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	staffList := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["staff"].([]any)
	require.Len(t, staffList, 1)
	assertJSONString(t, staffList[0].(map[string]any), "base_pay_minor", unsafeJSMinor)

	// 2. Pay run + lines (POST, GET list, GET detail)
	w = doJSONRequest(t, r, http.MethodPost, "/api/v1/pay-runs", map[string]any{
		"period_start":    "2026-11-01",
		"period_end":      "2026-11-30",
		"pay_date":        "2026-11-28",
		"currency":        "NGN",
		"idempotency_key": "people-http-pr-1",
		"lines": []map[string]any{
			{
				"staff_member_id":  staffID,
				"base_pay":         unsafeJSMajor,
				"bonus":            "100.00",
				"paye":             "50.00",
				"pension":          "25.00",
				"nhf":              "10.00",
				"other_deductions": "5.00",
			},
		},
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	prDetail := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["pay_run"].(map[string]any)
	prObj := prDetail["pay_run"].(map[string]any)
	assertJSONNumber(t, prObj, "id")
	assertJSONNumber(t, prObj, "currency_exponent")
	assertJSONString(t, prObj, "gross_total_minor", "9007199254750993")
	assertJSONString(t, prObj, "deductions_total_minor", "9000")
	assertJSONString(t, prObj, "net_total_minor", "9007199254741993")

	prLines := prDetail["lines"].([]any)
	require.Len(t, prLines, 1)
	line0 := prLines[0].(map[string]any)
	assertJSONNumber(t, line0, "id")
	assertJSONNumber(t, line0, "staff_member_id")
	assertJSONString(t, line0, "base_pay_minor", unsafeJSMinor)
	assertJSONString(t, line0, "bonus_minor", "10000")
	assertJSONString(t, line0, "paye_minor", "5000")
	assertJSONString(t, line0, "pension_minor", "2500")
	assertJSONString(t, line0, "nhf_minor", "1000")
	assertJSONString(t, line0, "other_deductions_minor", "500")
	assertJSONString(t, line0, "net_pay_minor", "9007199254741993")

	w = doJSONRequest(t, r, http.MethodGet, "/api/v1/pay-runs", nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	prList := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["pay_runs"].([]any)
	require.Len(t, prList, 1)
	assertJSONString(t, prList[0].(map[string]any), "gross_total_minor", "9007199254750993")
	assertJSONString(t, prList[0].(map[string]any), "deductions_total_minor", "9000")
	assertJSONString(t, prList[0].(map[string]any), "net_total_minor", "9007199254741993")

	// 3. Contractor payout (POST + GET)
	w = doJSONRequest(t, r, http.MethodPost, "/api/v1/contractor-payouts", map[string]any{
		"person_name":      "Tunde Electrician",
		"work_description": "Substation audit",
		"payout_date":      "2026-11-18",
		"gross":            unsafeJSMajor,
		"wht":              "100.00",
		"currency":         "NGN",
		"money_account_id": acc.ID,
		"idempotency_key":  "people-http-cp-1",
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	cpObj := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["payout"].(map[string]any)
	assertJSONNumber(t, cpObj, "id")
	assertJSONNumber(t, cpObj, "currency_exponent")
	assertJSONString(t, cpObj, "gross_minor", unsafeJSMinor)
	assertJSONString(t, cpObj, "wht_minor", "10000")
	assertJSONString(t, cpObj, "net_minor", "9007199254730993")

	w = doJSONRequest(t, r, http.MethodGet, "/api/v1/contractor-payouts", nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	cpList := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["payouts"].([]any)
	require.Len(t, cpList, 1)
	assertJSONString(t, cpList[0].(map[string]any), "gross_minor", unsafeJSMinor)
	assertJSONString(t, cpList[0].(map[string]any), "wht_minor", "10000")
	assertJSONString(t, cpList[0].(map[string]any), "net_minor", "9007199254730993")

	// 4. Employer (POST + GET)
	w = doJSONRequest(t, r, http.MethodPost, "/api/v1/employers", map[string]any{
		"name":            "Acme Corp",
		"role":            "Principal",
		"base_salary":     unsafeJSMajor,
		"currency":        "NGN",
		"idempotency_key": "people-http-emp-1",
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	empObj := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["employer"].(map[string]any)
	assertJSONNumber(t, empObj, "id")
	assertJSONString(t, empObj, "base_salary_minor", unsafeJSMinor)
	empID, err := empObj["id"].(json.Number).Int64()
	require.NoError(t, err)

	w = doJSONRequest(t, r, http.MethodGet, "/api/v1/employers", nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	empList := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["employers"].([]any)
	require.Len(t, empList, 1)
	assertJSONString(t, empList[0].(map[string]any), "base_salary_minor", unsafeJSMinor)

	// 5. Salary slip (POST + GET)
	w = doJSONRequest(t, r, http.MethodPost, "/api/v1/salary-slips", map[string]any{
		"employer_id":      empID,
		"employer_name":    "Acme Corp",
		"period_start":     "2026-11-01",
		"period_end":       "2026-11-30",
		"pay_date":         "2026-11-28",
		"gross":            unsafeJSMajor,
		"tax":              "100.00",
		"pension":          "50.00",
		"nhf":              "20.00",
		"other_deductions": "10.00",
		"currency":         "NGN",
		"money_account_id": acc.ID,
		"idempotency_key":  "people-http-slip-1",
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	slipObj := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["salary_slip"].(map[string]any)
	assertJSONNumber(t, slipObj, "id")
	assertJSONString(t, slipObj, "gross_minor", unsafeJSMinor)
	assertJSONString(t, slipObj, "tax_minor", "10000")
	assertJSONString(t, slipObj, "pension_minor", "5000")
	assertJSONString(t, slipObj, "nhf_minor", "2000")
	assertJSONString(t, slipObj, "other_deductions_minor", "1000")
	assertJSONString(t, slipObj, "net_minor", "9007199254722993")

	w = doJSONRequest(t, r, http.MethodGet, "/api/v1/salary-slips", nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	slipList := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["salary_slips"].([]any)
	require.Len(t, slipList, 1)
	assertJSONString(t, slipList[0].(map[string]any), "gross_minor", unsafeJSMinor)
	assertJSONString(t, slipList[0].(map[string]any), "net_minor", "9007199254722993")

	// 6. Gig (POST, GET, mark-paid)
	w = doJSONRequest(t, r, http.MethodPost, "/api/v1/gigs", map[string]any{
		"client_name":     "Global Studio",
		"title":           "Design System",
		"amount":          unsafeJSMajor,
		"platform_fee":    "250.00",
		"currency":        "NGN",
		"idempotency_key": "people-http-gig-1",
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	gigObj := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["gig"].(map[string]any)
	assertJSONNumber(t, gigObj, "id")
	assertJSONString(t, gigObj, "amount_minor", unsafeJSMinor)
	assertJSONString(t, gigObj, "platform_fee_minor", "25000")
	gigID, err := gigObj["id"].(json.Number).Int64()
	require.NoError(t, err)

	w = doJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/v1/gigs/%d/mark-paid", gigID), map[string]any{
		"paid_date":        "2026-11-20",
		"money_account_id": acc.ID,
	})
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	paidGig := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["gig"].(map[string]any)
	assertJSONString(t, paidGig, "amount_minor", unsafeJSMinor)
	assertJSONString(t, paidGig, "platform_fee_minor", "25000")

	w = doJSONRequest(t, r, http.MethodGet, "/api/v1/gigs", nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	gigList := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)["gigs"].([]any)
	require.Len(t, gigList, 1)
	assertJSONString(t, gigList[0].(map[string]any), "amount_minor", unsafeJSMinor)
	assertJSONString(t, gigList[0].(map[string]any), "platform_fee_minor", "25000")

	requireLedgerBalanced(t, pool, wsID)
}

func TestBudgetsAndTaxReadinessHTTP_MoneyFieldsSerializeAsStringsBeyondJSSafeInteger(t *testing.T) {
	pool := testPool(t)
	wsID, userID := createTestWorkspace(t, pool, "budgets-tax-json-str")
	svc := finance.NewService(pool)
	r := newJobsPeopleTestRouter(svc, wsID, userID)

	// 1. POST /api/v1/budgets with amount above JS MAX_SAFE_INTEGER
	w := doJSONRequest(t, r, http.MethodPost, "/api/v1/budgets", map[string]any{
		"name":       "Enterprise CapEx",
		"scope":      "business",
		"period":     "monthly",
		"amount":     unsafeJSMajor,
		"currency":   "NGN",
		"start_date": "2026-11-01",
		"end_date":   "2026-11-30",
	})
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	budgetObj := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)
	assertJSONNumber(t, budgetObj, "id")
	assertJSONNumber(t, budgetObj, "currency_exponent")
	assertJSONString(t, budgetObj, "amount_minor", unsafeJSMinor)
	assertJSONString(t, budgetObj, "income_goal_minor", "0")
	budgetID, err := budgetObj["id"].(json.Number).Int64()
	require.NoError(t, err)

	// 2. GET /api/v1/budgets & GET /api/v1/budgets/:id
	w = doJSONRequest(t, r, http.MethodGet, "/api/v1/budgets", nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	budgetList := decodeJSONStrict(t, w.Body.Bytes())["data"].([]any)
	require.Len(t, budgetList, 1)
	assertJSONString(t, budgetList[0].(map[string]any), "amount_minor", unsafeJSMinor)
	assertJSONString(t, budgetList[0].(map[string]any), "income_goal_minor", "0")

	w = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/budgets/%d", budgetID), nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	gotBudget := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)
	assertJSONString(t, gotBudget, "amount_minor", unsafeJSMinor)

	// 3. GET /api/v1/budgets/:id/status
	w = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/budgets/%d/status", budgetID), nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	statusObj := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)
	assertJSONString(t, statusObj, "budget_amount_minor", unsafeJSMinor)
	assertJSONString(t, statusObj, "actual_spending_minor", "0")
	assertJSONString(t, statusObj, "remaining_minor", unsafeJSMinor)
	assertJSONNumber(t, statusObj, "usage_basis_points")
	statusBudget := statusObj["budget"].(map[string]any)
	assertJSONString(t, statusBudget, "amount_minor", unsafeJSMinor)
	assertJSONString(t, statusBudget, "income_goal_minor", "0")

	// 4. GET /api/v1/reports/tax-readiness
	w = doJSONRequest(t, r, http.MethodGet, "/api/v1/reports/tax-readiness?from_date=2026-11-01&to_date=2026-11-30&scope=business", nil)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	report := decodeJSONStrict(t, w.Body.Bytes())["data"].(map[string]any)

	outVAT := report["output_vat"].(map[string]any)
	assertJSONString(t, outVAT, "taxable_sales_minor", "0")
	assertJSONString(t, outVAT, "output_vat_minor", "0")
	assertJSONString(t, outVAT, "total_gross_minor", "0")
	assertJSONNumber(t, outVAT, "invoices_count")
	assertJSONNumber(t, outVAT, "sales_count")
	assertJSONNumber(t, outVAT, "total_count")

	inVAT := report["input_vat"].(map[string]any)
	assertJSONString(t, inVAT, "taxable_purchases_minor", "0")
	assertJSONString(t, inVAT, "input_vat_minor", "0")
	assertJSONString(t, inVAT, "total_gross_minor", "0")
	assertJSONNumber(t, inVAT, "purchases_count")

	netVAT := report["net_vat"].(map[string]any)
	assertJSONString(t, netVAT, "net_vat_payable_minor", "0")
}

func TestJobPaymentDetailView_NestedAllocationsAndLedgerLinesSerializeAsStrings(t *testing.T) {
	const big int64 = 9007199254740993
	view := finance.JobPaymentDetailView{
		Payment: finance.JobPaymentView{
			Payment:          db.Payment{ID: 11, WorkspaceID: 7, Currency: "NGN", CurrencyExponent: 2, TotalAmountMinor: big},
			TotalAmountMinor: big,
		},
		Legs: []finance.JobPaymentLegView{
			{PaymentLeg: db.PaymentLeg{ID: 12, PaymentID: 11, MoneyAccountID: 3, AmountMinor: big}, AmountMinor: big},
		},
		Allocations: []finance.JobPaymentAllocationView{
			{PaymentAllocation: db.PaymentAllocation{ID: 13, PaymentID: 11, DocumentType: "invoice", DocumentID: 9, AmountMinor: big}, AmountMinor: big},
		},
		Lines: []finance.JobLedgerLineView{
			{LedgerLine: db.LedgerLine{ID: 14, LedgerEntryID: 20, AccountClass: "asset", DebitMinor: big, CreditMinor: 0}, DebitMinor: big, CreditMinor: 0},
			{LedgerLine: db.LedgerLine{ID: 15, LedgerEntryID: 20, AccountClass: "asset", DebitMinor: 0, CreditMinor: big}, DebitMinor: 0, CreditMinor: big},
		},
	}
	raw, err := json.Marshal(view)
	require.NoError(t, err)
	decoded := decodeJSONStrict(t, raw)

	pmt := decoded["payment"].(map[string]any)
	assertJSONNumber(t, pmt, "id")
	assertJSONString(t, pmt, "total_amount_minor", unsafeJSMinor)

	legs := decoded["payment_legs"].([]any)
	require.Len(t, legs, 1)
	assertJSONNumber(t, legs[0].(map[string]any), "id")
	assertJSONString(t, legs[0].(map[string]any), "amount_minor", unsafeJSMinor)

	allocs := decoded["allocations"].([]any)
	require.Len(t, allocs, 1)
	assertJSONNumber(t, allocs[0].(map[string]any), "id")
	assertJSONString(t, allocs[0].(map[string]any), "amount_minor", unsafeJSMinor)

	llines := decoded["ledger_lines"].([]any)
	require.Len(t, llines, 2)
	assertJSONNumber(t, llines[0].(map[string]any), "id")
	assertJSONString(t, llines[0].(map[string]any), "debit_minor", unsafeJSMinor)
	assertJSONString(t, llines[0].(map[string]any), "credit_minor", "0")
	assertJSONString(t, llines[1].(map[string]any), "debit_minor", "0")
	assertJSONString(t, llines[1].(map[string]any), "credit_minor", unsafeJSMinor)
}
