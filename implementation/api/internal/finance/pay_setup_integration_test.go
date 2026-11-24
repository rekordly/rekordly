package finance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestPayrollDefaultsAndPartialPayment(t *testing.T) {
	pool := testPool(t)
	ws, user := createTestWorkspace(t, pool, "pay-setup")
	ctx := context.Background()
	svc := finance.NewService(pool)
	account, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{
		Name: "Bank", AccountType: "bank", Currency: "NGN", OpeningBalance: 100000000,
	})
	require.NoError(t, err)
	items := []finance.PayItem{{Name: "Transport", Kind: "earning", Amount: "5000"}, {Name: "Advance", Kind: "deduction", Amount: "2000"}}
	ada, err := svc.CreateStaffMember(ctx, ws, finance.CreateStaffMemberInput{
		FullName: "Ada", BasePay: "100000",
		PaySetup: &finance.PaySetup{EffectiveOn: "2026-12-01", BasePay: "120000", WithholdPAYE: true, PAYE: "4000", Items: items},
	})
	require.NoError(t, err)
	router := newJobsPeopleTestRouter(svc, ws, user)
	detailURL := fmt.Sprintf("/api/v1/staff/%d", ada.ID)
	resp := doJSONRequest(t, router, http.MethodGet, detailURL, nil)
	require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
	require.Contains(t, resp.Body.String(), `"name":"Transport"`)
	resp = doJSONRequest(t, router, http.MethodPut, detailURL+"/pay-setup", finance.PaySetup{
		EffectiveOn: "2027-01-01", BasePay: "140000", Items: items,
	})
	require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
	resp = doJSONRequest(t, router, http.MethodGet, "/api/v1/staff?effective_on=2026-12-31", nil)
	require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
	require.Contains(t, resp.Body.String(), `"base_pay":"120000"`)
	ben, err := svc.CreateStaffMember(ctx, ws, finance.CreateStaffMemberInput{FullName: "Ben", BasePay: "50000"})
	require.NoError(t, err)

	previous, err := svc.CreatePayRun(ctx, ws, user, finance.CreatePayRunInput{PeriodStart: "2026-11-01", PeriodEnd: "2026-11-30", PayDate: "2026-12-02"})
	require.NoError(t, err)
	require.EqualValues(t, 15000000, previous.PayRun.NetTotalMinor)

	input := finance.CreatePayRunInput{PeriodStart: "2026-12-01", PeriodEnd: "2026-12-31", PayDate: "2026-12-31"}
	draft, err := svc.CreatePayRun(ctx, ws, user, input)
	require.NoError(t, err)
	require.EqualValues(t, 16900000, draft.PayRun.NetTotalMinor)

	paid, err := svc.PayPayRun(ctx, ws, user, draft.PayRun.ID, finance.PayPayRunInput{
		MoneyAccountID: account.ID, StaffIDs: []int64{ben.ID},
	})
	require.NoError(t, err)
	require.NotZero(t, paid.RemainingRunID)
	require.EqualValues(t, 5000000, paid.PayRun.NetTotalMinor)
	require.Len(t, paid.Lines, 1)
	require.Equal(t, ben.ID, paid.Lines[0].StaffMemberID)

	pending, err := svc.GetPayRun(ctx, ws, paid.RemainingRunID)
	require.NoError(t, err)
	require.Equal(t, "draft", pending.PayRun.Status)
	require.EqualValues(t, 11900000, pending.PayRun.NetTotalMinor)
	require.Len(t, pending.Lines, 1)
	require.Equal(t, ada.ID, pending.Lines[0].StaffMemberID)
	require.Equal(t, items, pending.Lines[0].Items)

	current, err := svc.GetAccount(ctx, ws, account.ID)
	require.NoError(t, err)
	require.EqualValues(t, 95000000, current.CurrentBalanceMinor)

	duplicate, err := svc.CreatePayRun(ctx, ws, user, input)
	require.NoError(t, err)
	_, err = svc.PayPayRun(ctx, ws, user, duplicate.PayRun.ID, finance.PayPayRunInput{MoneyAccountID: account.ID, StaffIDs: []int64{ben.ID}})
	require.ErrorContains(t, err, "already been paid")
}

func TestSalaryDepositMatchDoesNotPostAgain(t *testing.T) {
	pool := testPool(t)
	ws, user := createTestWorkspace(t, pool, "salary-match")
	ctx := context.Background()
	svc := finance.NewService(pool)
	account, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Salary account", AccountType: "bank", Currency: "NGN"})
	require.NoError(t, err)
	deposit, err := svc.CreateTransaction(ctx, ws, user, finance.CreateTransactionInput{
		Direction: "money_in", AmountMajor: "116000", MoneyAccountID: account.ID, EffectiveDate: "2026-11-24", Purpose: "Salary credit",
	})
	require.NoError(t, err)
	input := finance.CreateSalarySlipInput{
		EmployerName: "Employer", PayDate: "2026-11-24", Gross: "120000", Tax: "3000", Net: "116000",
		MoneyAccountID: account.ID, ExistingTransactionID: deposit.Transaction.ID, DifferenceReason: "One-off deduction",
		SaveSetup: true, IdempotencyKey: "matched-salary",
	}
	slip, err := svc.CreateSalarySlip(ctx, ws, user, input)
	require.NoError(t, err)
	require.Equal(t, deposit.Transaction.ID, slip.MoneyTransactionID.Int64)
	require.False(t, slip.LedgerEntryID.Valid)
	current, err := svc.GetAccount(ctx, ws, account.ID)
	require.NoError(t, err)
	require.EqualValues(t, 11600000, current.CurrentBalanceMinor)

	var reason string
	require.NoError(t, pool.QueryRow(ctx, `SELECT difference_reason FROM salary_slip_details WHERE salary_slip_id=$1`, slip.ID).Scan(&reason))
	require.Equal(t, "One-off deduction", reason)
	var base string
	require.NoError(t, pool.QueryRow(ctx, `SELECT setup->>'base_pay' FROM salary_setups WHERE workspace_id=$1`, ws).Scan(&base))
	require.Equal(t, "120000.00", base)
	input.IdempotencyKey = "duplicate-match"
	_, err = svc.CreateSalarySlip(ctx, ws, user, input)
	require.ErrorContains(t, err, "already linked")
}

func TestSalarySetupsAreIndependentByEmployer(t *testing.T) {
	pool, user, _, ws, businessWS := createPersonalAndBusinessEnv(t, "salary-setups")
	ctx := context.Background()
	svc := finance.NewService(pool)
	account, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Salary account", AccountType: "bank", Currency: "NGN"})
	require.NoError(t, err)
	secondAccount, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Other bank", AccountType: "bank", Currency: "NGN"})
	require.NoError(t, err)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(finance.ContextWorkspaceKey, finance.WorkspaceContext{
			WorkspaceID: ws, UserID: user, Kind: "personal", Permissions: []string{"money.view", "money.create"},
		})
	})
	finance.NewHandler(svc, nil).RegisterPeopleRoutes(router.Group("/api/v1"))

	first := finance.PaySetup{EmployerName: "First Company", BasePay: "120000", Pension: "4000", MoneyAccountID: account.ID}
	response := doJSONRequest(t, router, http.MethodPut, "/api/v1/salary-setup", first)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())

	secondItems := []finance.PayItem{
		{Name: "Transport", Kind: "earning", Amount: "5000"},
		{Name: "Pension", Kind: "deduction", Amount: "3000"},
	}
	slip, err := svc.CreateSalarySlip(ctx, ws, user, finance.CreateSalarySlipInput{
		EmployerName: "Second Company", Gross: "100000", Tax: "2000", Items: secondItems,
		Net: "99000", DifferenceReason: "One-off deduction", PayDate: "2026-11-24",
		MoneyAccountID: secondAccount.ID, SaveSetup: true, IdempotencyKey: "second-company-salary",
	})
	require.NoError(t, err)
	require.EqualValues(t, 9900000, slip.NetMinor)

	readSetups := func() map[string]finance.PaySetup {
		t.Helper()
		response := doJSONRequest(t, router, http.MethodGet, "/api/v1/salary-setups", nil)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var envelope struct {
			Data struct {
				Setups []struct {
					Key   string           `json:"key"`
					Setup finance.PaySetup `json:"setup"`
				} `json:"setups"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(response.Body.Bytes(), &envelope))
		setups := make(map[string]finance.PaySetup)
		for _, row := range envelope.Data.Setups {
			setups[row.Key] = row.Setup
		}
		return setups
	}
	setups := readSetups()
	require.Len(t, setups, 2)
	require.Equal(t, first, setups["first company"])
	second := setups["second company"]
	require.Equal(t, "100000.00", second.BasePay)
	require.Equal(t, secondItems, second.Items)
	require.Equal(t, secondAccount.ID, second.MoneyAccountID)
	require.Equal(t, "2000.00", second.PAYE)

	first.EmployerName = " FIRST COMPANY "
	first.BasePay = "130000"
	response = doJSONRequest(t, router, http.MethodPut, "/api/v1/salary-setup", first)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	setups = readSetups()
	require.Len(t, setups, 2)
	require.Equal(t, "130000", setups["first company"].BasePay)
	require.Equal(t, second, setups["second company"])

	response = doJSONRequest(t, router, http.MethodGet, "/api/v1/salary-setup", nil)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.Contains(t, response.Body.String(), `"base_pay":"130000"`)
	var businessSetups int
	require.NoError(t, pool.QueryRow(ctx, "SELECT count(*) FROM salary_setups WHERE workspace_id=$1", businessWS).Scan(&businessSetups))
	require.Zero(t, businessSetups)
}
