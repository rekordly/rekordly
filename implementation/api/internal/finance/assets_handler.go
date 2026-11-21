package finance

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

func (h *Handler) RegisterAssetRoutes(protected *gin.RouterGroup) {
	protected.GET("/assets", h.listAssets)
	protected.POST("/assets", h.addAsset)
	protected.POST("/assets/receipt-authorizations", h.authorizeAssetReceipt)
	protected.POST("/assets/receipts", h.registerAssetReceipt)
	protected.GET("/assets/:id", h.getAsset)
	protected.POST("/assets/:id/depreciate", h.depreciateAsset)
	protected.POST("/assets/depreciate-all", h.depreciateAllAssets)
	protected.POST("/assets/:id/rent-income", h.recordAssetRent)
	protected.POST("/assets/:id/dispose", h.disposeAsset)
}

func requireAssetRead(c *gin.Context) (WorkspaceContext, bool) {
	ws, ok := requirePermission(c, "money.view")
	if !ok || ws.Kind == "business" {
		return ws, ok
	}
	return requirePersonalWorkspace(c)
}

func (h *Handler) listAssets(c *gin.Context) {
	ws, ok := requireAssetRead(c)
	if !ok {
		return
	}

	status := c.DefaultQuery("status", "active")
	if status != "active" && status != "disposed" && !(ws.Kind == "personal" && status == "draft") {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_STATUS", "message": "Choose active or disposed assets."}})
		return
	}
	before, err := strconv.ParseInt(c.DefaultQuery("before_id", "0"), 10, 64)
	limit, limitErr := strconv.ParseInt(c.DefaultQuery("limit", "25"), 10, 32)
	if err != nil || before < 0 || limitErr != nil || limit < 1 || limit > 100 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_PAGE", "message": "Choose a valid page."}})
		return
	}

	assets, err := h.service.queries.ListAssets(c.Request.Context(), db.ListAssetsParams{
		WorkspaceID: ws.WorkspaceID,
		Limit:       int32(limit + 1),
		Status:      pgtype.Text{String: status, Valid: true},
		BeforeID:    pgtype.Int8{Int64: before, Valid: before > 0},
		Search:      optionalPgText(strings.TrimSpace(c.Query("search"))),
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_READ_FAILED", "message": "Could not load assets."}})
		return
	}

	type assetRow struct {
		assetJSON
		BookValueMinor int64  `json:"book_value_minor,string"`
		RentEarnedMinor int64 `json:"rent_earned_minor,string"`
		OutletName string     `json:"outlet_name"`
	}
	var nextBeforeID *int64
	if int64(len(assets)) > limit {
		assets = assets[:limit]
		nextBeforeID = &assets[len(assets)-1].ID
	}
	ctx := c.Request.Context()
	ids := make([]int64, 0, len(assets))
	for _, asset := range assets {
		ids = append(ids, asset.ID)
	}
	facts, err := h.service.queries.ListAssetPageFacts(ctx, db.ListAssetPageFactsParams{WorkspaceID: ws.WorkspaceID, AssetIds: ids})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_READ_FAILED", "message": "Could not load asset details."}})
		return
	}
	factByAsset := make(map[int64]db.ListAssetPageFactsRow, len(facts))
	for _, fact := range facts {
		factByAsset[fact.ID] = fact
	}

	workspace, err := h.service.queries.GetWorkspaceProfile(ctx, ws.WorkspaceID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_READ_FAILED", "message": "Could not load the workspace currency."}})
		return
	}
	today := time.Now().UTC()
	if tz, err := time.LoadLocation(workspace.Timezone); err == nil {
		today = today.In(tz)
	}
	yearStart := time.Date(today.Year(), time.January, 1, 0, 0, 0, 0, time.UTC)
	asOf := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)
	totals, err := h.service.queries.GetAssetListTotals(ctx, db.GetAssetListTotalsParams{
		WorkspaceID: ws.WorkspaceID, Currency: workspace.BaseCurrency,
		FromDate: pgtype.Date{Time: yearStart, Valid: true}, ToDate: pgtype.Date{Time: asOf, Valid: true},
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_READ_FAILED", "message": "Could not load asset totals."}})
		return
	}

	rows := make([]assetRow, 0, len(assets))
	for _, asset := range assets {
		rows = append(rows, assetRow{
			assetJSON: newAssetJSON(asset),
			BookValueMinor: asset.AcquisitionCostMinor - asset.AccumulatedDepreciationMinor,
			RentEarnedMinor: factByAsset[asset.ID].RentMinor,
			OutletName: factByAsset[asset.ID].OutletName,
		})
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"assets": rows, "next_before_id": nextBeforeID,
		"totals": gin.H{
			"currency": workspace.BaseCurrency, "currency_exponent": CurrencyExponent(workspace.BaseCurrency),
			"cost_minor": strconv.FormatInt(totals.CostMinor, 10),
			"book_value_minor": strconv.FormatInt(totals.BookValueMinor, 10),
			"rent_this_year_minor": strconv.FormatInt(totals.RentThisYearMinor, 10),
		},
	}})
}

func (h *Handler) getAsset(c *gin.Context) {
	ws, ok := requireAssetRead(c)
	if !ok {
		return
	}

	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Choose an asset."}})
		return
	}
	detail, err := h.service.GetPersonalAssetDetail(c.Request.Context(), ws.WorkspaceID, id)
	if err != nil {
		personalFinanceError(c, err)
		return
	}

	rent, err := h.service.queries.SumAssetRent(c.Request.Context(), db.SumAssetRentParams{
		WorkspaceID: ws.WorkspaceID,
		AssetID:     id,
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_READ_FAILED", "message": "Could not load asset rent."}})
		return
	}

	asset := detail.Asset
	var due int64
	if asset.Status == "active" && asset.DepreciationMethod == "straight_line" && asset.DepreciationStartDate.Valid {
		due = depreciationDue(asset.AcquisitionCostMinor, asset.ResidualValueMinor,
			asset.AccumulatedDepreciationMinor, asset.UsefulLifeMonths.Int32,
			asset.DepreciationStartDate.Time, time.Now().UTC())
	}
	view := newAssetDetailJSON(detail)
	view.RentEarnedMinor = rent
	view.DepreciationDueMinor = due
	c.JSON(http.StatusOK, gin.H{"data": view})
}

func (h *Handler) depreciateAsset(c *gin.Context) {
	ws, ok := requireAssetWrite(c)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Choose an asset."}})
		return
	}
	var in struct {
		ThroughDate    string `json:"through_date" binding:"required"`
		IdempotencyKey string `json:"idempotency_key"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_DATE", "message": "Choose a date through today."}})
		return
	}
	through, err := parseDateStrict(in.ThroughDate)
	if err != nil {
		personalFinanceError(c, errAssetPostingDate)
		return
	}
	key := c.GetHeader("Idempotency-Key")
	if key == "" {
		key = in.IdempotencyKey
	}
	amount, err := h.service.DepreciateAsset(c.Request.Context(), ws.WorkspaceID, ws.UserID, id, through, key)
	if err != nil {
		if errors.Is(err, ErrNotFound) || errors.Is(err, ErrDuplicateIdempotent) ||
			errors.Is(err, errAssetPostingDate) || errors.Is(err, errAssetPostingKey) {
			personalFinanceError(c, err)
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_POST_FAILED", "message": "Could not post depreciation."}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"posted_minor": strconv.FormatInt(amount, 10)}})
}

func (h *Handler) depreciateAllAssets(c *gin.Context) {
	ws, ok := requireAssetWrite(c)
	if !ok {
		return
	}
	rawDate := c.Query("through_date")
	through, err := parseDateStrict(rawDate)
	if err != nil || through.After(time.Now().UTC()) {
		personalFinanceError(c, errAssetPostingDate)
		return
	}
	before, err := strconv.ParseInt(c.DefaultQuery("before_id", "0"), 10, 64)
	if err != nil || before < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_PAGE", "message": "Choose a valid page."}})
		return
	}
	ctx := c.Request.Context()
	ids, err := h.service.queries.ListDepreciatingAssetIDs(ctx, db.ListDepreciatingAssetIDsParams{
		WorkspaceID: ws.WorkspaceID,
		ThroughDate: pgtype.Date{Time: through, Valid: true},
		BeforeID:    pgtype.Int8{Int64: before, Valid: before > 0},
		Search:      optionalPgText(strings.TrimSpace(c.Query("search"))),
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_READ_FAILED", "message": "Could not load assets for depreciation."}})
		return
	}
	var nextBeforeID *int64
	if len(ids) > 200 {
		ids = ids[:200]
		nextBeforeID = &ids[len(ids)-1]
	}
	posted := 0
	failed := make([]int64, 0)
	for _, id := range ids {
		key := fmt.Sprintf("asset:depreciate-all:%d:%s", id, through.Format("2006-01-02"))
		amount, err := h.service.DepreciateAsset(ctx, ws.WorkspaceID, ws.UserID, id, through, key)
		if err != nil {
			failed = append(failed, id)
			continue
		}
		if amount > 0 {
			posted++
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"checked": len(ids), "posted": posted, "failed_asset_ids": failed, "next_before_id": nextBeforeID,
	}})
}

func (h *Handler) recordAssetRent(c *gin.Context) {
	ws, ok := requireAssetWrite(c)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Choose an asset."}})
		return
	}
	var in AssetRentInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_RENT", "message": "Enter the rent, date and account."}})
		return
	}
	key := c.GetHeader("Idempotency-Key")
	if key == "" {
		key = in.IdempotencyKey
	}
	event, err := h.service.RecordAssetRent(c.Request.Context(), ws.WorkspaceID, ws.UserID, id, key, in)
	if err != nil {
		switch {
		case errors.Is(err, ErrNotFound), errors.Is(err, ErrDuplicateIdempotent),
			errors.Is(err, ErrForbiddenAccount), errors.Is(err, ErrAccountArchived), errors.Is(err, ErrAccountCurrencyMismatch),
			errors.Is(err, errAssetPostingKey), errors.Is(err, errAssetPostingDate), errors.Is(err, errAssetRentAmount),
			errors.Is(err, errAssetRentStatus), errors.Is(err, errAssetRentCustomer):
			personalFinanceError(c, err)
		default:
			c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_POST_FAILED", "message": "Could not record rent."}})
		}
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{
		"event_id": event.ID, "amount_minor": strconv.FormatInt(event.AmountMinor, 10),
	}})
}

func (h *Handler) disposeAsset(c *gin.Context) {
	ws, ok := requireAssetWrite(c)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Choose an asset."}})
		return
	}
	var in struct {
		DisposalDate   string `json:"disposal_date" binding:"required"`
		Proceeds       string `json:"proceeds"`
		ProceedsMinor  int64  `json:"proceeds_minor,string"`
		MoneyAccountID int64  `json:"money_account_id"`
		Note           string `json:"note"`
		IdempotencyKey string `json:"idempotency_key"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_DISPOSAL", "message": "Enter a disposal date and any proceeds."}})
		return
	}
	detail, err := h.service.disposeAsset(c.Request.Context(), ws.WorkspaceID, ws.UserID, c.GetHeader("Idempotency-Key"), DisposeAssetInput{
		AssetID: id, DisposalDate: in.DisposalDate, Proceeds: in.Proceeds,
		ProceedsMinor: in.ProceedsMinor, MoneyAccountID: in.MoneyAccountID,
		Notes: in.Note, IdempotencyKey: in.IdempotencyKey,
	}, true)
	if err != nil {
		personalFinanceError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": newAssetDetailJSON(detail)})
}

func (h *Handler) addAsset(c *gin.Context) {
	ws, ok := requireAssetWrite(c)
	if !ok {
		return
	}
	var in AddAssetInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ASSET", "message": "Enter the asset name, type, date, cost and how it was paid."}})
		return
	}

	detail, err := h.service.AddAsset(c.Request.Context(), ws.WorkspaceID, ws.UserID, c.GetHeader("Idempotency-Key"), in)
	if err != nil {
		switch {
		case errors.Is(err, errAssetName), errors.Is(err, errAssetType), errors.Is(err, errAssetPostingDate),
			errors.Is(err, errAssetPostingKey), errors.Is(err, errAssetCost), errors.Is(err, errAssetResidual),
			errors.Is(err, errAssetLife), errors.Is(err, errAssetPaymentMethod), errors.Is(err, errAssetSupplier),
			errors.Is(err, errAssetLocation), errors.Is(err, ErrEvidenceAsset), errors.Is(err, ErrForbiddenAccount), errors.Is(err, ErrAccountArchived),
			errors.Is(err, ErrAccountCurrencyMismatch):
			personalFinanceError(c, err)
		default:
			c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "ASSET_POST_FAILED", "message": "Could not add the asset."}})
		}
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": newAssetDetailJSON(detail)})
}

func requireAssetWrite(c *gin.Context) (WorkspaceContext, bool) {
	ws, ok := requirePermission(c, "money.create")
	if !ok || ws.Kind == "business" {
		return ws, ok
	}
	return requirePersonalWorkspace(c)
}

type assetJSON struct {
	db.Asset
	AcquisitionCostMinor          int64   `json:"acquisition_cost_minor,string"`
	ResidualValueMinor            int64   `json:"residual_value_minor,string"`
	AccumulatedDepreciationMinor   int64   `json:"accumulated_depreciation_minor,string"`
	LatestManualValueMinor         *string `json:"latest_manual_value_minor"`
	DisposalProceedsMinor          *string `json:"disposal_proceeds_minor"`
	DisposalCostsMinor             *string `json:"disposal_costs_minor"`
	RealizedGainLossMinor          *string `json:"realized_gain_loss_minor"`
}

func assetOptionalMinor(amount pgtype.Int8) *string {
	if !amount.Valid {
		return nil
	}
	value := strconv.FormatInt(amount.Int64, 10)
	return &value
}

func newAssetJSON(asset db.Asset) assetJSON {
	return assetJSON{
		Asset: asset, AcquisitionCostMinor: asset.AcquisitionCostMinor, ResidualValueMinor: asset.ResidualValueMinor,
		AccumulatedDepreciationMinor: asset.AccumulatedDepreciationMinor,
		LatestManualValueMinor: assetOptionalMinor(asset.LatestManualValueMinor),
		DisposalProceedsMinor: assetOptionalMinor(asset.DisposalProceedsMinor),
		DisposalCostsMinor: assetOptionalMinor(asset.DisposalCostsMinor),
		RealizedGainLossMinor: assetOptionalMinor(asset.RealizedGainLossMinor),
	}
}

type assetEventJSON struct {
	db.AssetEvent
	AmountMinor        int64 `json:"amount_minor,string"`
	DisposalCostsMinor int64 `json:"disposal_costs_minor,string"`
}

type assetValuationJSON struct {
	db.AssetValuation
	ValueMinor int64 `json:"value_minor,string"`
}

type assetDetailJSON struct {
	Asset                assetJSON           `json:"asset"`
	Events               []assetEventJSON    `json:"events"`
	Valuations           []assetValuationJSON `json:"valuations"`
	RentEarnedMinor      int64               `json:"rent_earned_minor,string"`
	BookValueMinor       int64               `json:"book_value_minor,string"`
	DepreciationDueMinor int64               `json:"depreciation_due_minor,string"`
}

func newAssetDetailJSON(detail AssetDetail) assetDetailJSON {
	events := make([]assetEventJSON, 0, len(detail.Events))
	for _, event := range detail.Events {
		events = append(events, assetEventJSON{AssetEvent: event, AmountMinor: event.AmountMinor, DisposalCostsMinor: event.DisposalCostsMinor})
	}
	valuations := make([]assetValuationJSON, 0, len(detail.Valuations))
	for _, valuation := range detail.Valuations {
		valuations = append(valuations, assetValuationJSON{AssetValuation: valuation, ValueMinor: valuation.ValueMinor})
	}
	return assetDetailJSON{
		Asset: newAssetJSON(detail.Asset), Events: events, Valuations: valuations,
		BookValueMinor: detail.Asset.AcquisitionCostMinor - detail.Asset.AccumulatedDepreciationMinor,
	}
}
