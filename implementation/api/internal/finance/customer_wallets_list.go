package finance

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/rekordly/rekordly-api/internal/db"
)

// CustomerWalletRow is one customer's prepaid balance on the wallets page.
type CustomerWalletRow struct {
	CustomerID       int64      `json:"customer_id"`
	CustomerName     string     `json:"customer_name"`
	CustomerPhone    string     `json:"customer_phone"`
	Currency         string     `json:"currency"`
	CurrencyExponent int32      `json:"currency_exponent"`
	BalanceMinor     int64      `json:"balance_minor,string"`
	UpdatedAt        *time.Time `json:"updated_at"`
}

// CustomerWalletTotals sums wallets for one currency.
type CustomerWalletTotals struct {
	Currency               string `json:"currency"`
	CurrencyExponent       int32  `json:"currency_exponent"`
	HeldMinor              int64  `json:"held_minor,string"`
	CustomersWithBalance   int64  `json:"customers_with_balance"`
	DepositsThisMonthMinor int64  `json:"deposits_this_month_minor,string"`
	UsedThisMonthMinor     int64  `json:"used_this_month_minor,string"`
}

type CustomerWalletList struct {
	Wallets    []CustomerWalletRow    `json:"wallets"`
	Totals     []CustomerWalletTotals `json:"totals"`
	NextOffset *int32                 `json:"next_offset"`
}

const customerWalletPageSize = 50

// ListCustomerWallets returns every customer wallet (largest balance first) and
// the totals per currency, so the wallets page loads without choosing a customer.
func (s *Service) ListCustomerWallets(ctx context.Context, workspaceID int64, search string, offset int32) (CustomerWalletList, error) {
	if offset < 0 {
		offset = 0
	}
	params := db.ListCustomerWalletsParams{WorkspaceID: workspaceID, Limit: customerWalletPageSize + 1, Offset: offset}
	if term := strings.TrimSpace(search); term != "" {
		params.Search = pgtype.Text{String: term, Valid: true}
	}
	rows, err := s.queries.ListCustomerWallets(ctx, params)
	if err != nil {
		return CustomerWalletList{}, err
	}
	totals, err := s.queries.CustomerWalletTotals(ctx, workspaceID)
	if err != nil {
		return CustomerWalletList{}, err
	}

	out := CustomerWalletList{Wallets: make([]CustomerWalletRow, 0, len(rows)), Totals: make([]CustomerWalletTotals, 0, len(totals))}
	if len(rows) > customerWalletPageSize {
		rows = rows[:customerWalletPageSize]
		next := offset + customerWalletPageSize
		out.NextOffset = &next
	}
	for _, row := range rows {
		item := CustomerWalletRow{
			CustomerID:       row.CustomerID,
			CustomerName:     row.CustomerName,
			CustomerPhone:    row.CustomerPhone.String,
			Currency:         row.Currency,
			CurrencyExponent: row.CurrencyExponent,
			BalanceMinor:     row.BalanceMinor,
		}
		if row.UpdatedAt.Valid {
			updated := row.UpdatedAt.Time
			item.UpdatedAt = &updated
		}
		out.Wallets = append(out.Wallets, item)
	}
	for _, total := range totals {
		out.Totals = append(out.Totals, CustomerWalletTotals(total))
	}
	return out, nil
}

// @Summary List customer wallets
// @Description Lists customer wallets with balances and totals per currency.
// @Tags wallets
// @Produce json
// @Param search query string false "Customer name"
// @Param offset query int false "Offset for the next page"
// @Success 200 {object} map[string]any
// @Router /api/v1/customer-wallets [get]
func (h *Handler) listCustomerWallets(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "sales.view", "invoices.view", "contacts.view")
	if !ok {
		return
	}
	offset, _ := strconv.ParseInt(c.Query("offset"), 10, 32)
	list, err := h.service.ListCustomerWallets(c.Request.Context(), wsCtx.WorkspaceID, c.Query("search"), int32(offset))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": "Could not load customer wallets"}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": list})
}
