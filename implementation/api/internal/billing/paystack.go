package billing

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/rekordly/rekordly-api/internal/paystack"
)

var (
	ErrProviderUnavailable      = errors.New("PROVIDER_TEMPORARILY_UNAVAILABLE")
	ErrSubscriptionCannotResume = errors.New("SUBSCRIPTION_CANNOT_RESUME")
	ErrInvalidWebhookSig        = errors.New("invalid paystack webhook signature")
)

type InitializeCheckoutRequest struct {
	Email       string         `json:"email"`
	AmountMinor int64          `json:"amount"`
	Currency    string         `json:"currency"`
	Reference   string         `json:"reference"`
	CallbackURL string         `json:"callback_url,omitempty"`
	PlanCode    string         `json:"plan,omitempty"`
	Metadata    map[string]any `json:"metadata,omitempty"`
}

type InitializeCheckoutResponse struct {
	AuthorizationURL string `json:"authorization_url"`
	AccessCode       string `json:"access_code"`
	Reference        string `json:"reference"`
}

type VerifyTransactionResponse struct {
	Reference   string    `json:"reference"`
	Status      string    `json:"status"` // success, failed, abandoned
	AmountMinor int64     `json:"amount"`
	Currency    string    `json:"currency"`
	Channel     string    `json:"channel"`
	PaidAt      time.Time `json:"paid_at"`
	Customer    struct {
		ID   int64  `json:"id"`
		Code string `json:"customer_code"`
	} `json:"customer"`
	Authorization struct {
		Code string `json:"authorization_code"`
	} `json:"authorization"`
	Plan struct {
		ID   int64  `json:"id"`
		Code string `json:"plan_code"`
	} `json:"plan_object"`
}

type RefundRequest struct {
	TransactionRef string `json:"transaction"`
	AmountMinor    int64  `json:"amount"`
	Currency       string `json:"currency"`
}

type RefundResponse struct {
	RefundRef string `json:"id"`
	Status    string `json:"status"`
}

type PaymentProvider interface {
	IsConfigured() bool
	InitializeCheckout(ctx context.Context, req InitializeCheckoutRequest) (InitializeCheckoutResponse, error)
	VerifyTransaction(ctx context.Context, reference string) (VerifyTransactionResponse, error)
	RefundTransaction(ctx context.Context, req RefundRequest) (RefundResponse, error)
	VerifyWebhookSignature(rawBody []byte, signatureHeader string) bool
}

type PaystackProvider struct {
	client *paystack.Client
}

// NewPaystackProvider creates a Paystack billing provider backed by the shared Paystack client.
// webhookSecret is accepted only as a deprecated fallback if secretKey is empty.
func NewPaystackProvider(secretKey, webhookSecret, baseURL string, timeout time.Duration) *PaystackProvider {
	return &PaystackProvider{
		client: paystack.NewClient(secretKey, webhookSecret, baseURL, timeout),
	}
}

func (p *PaystackProvider) IsConfigured() bool {
	return p != nil && p.client.IsConfigured()
}

func (p *PaystackProvider) VerifyWebhookSignature(rawBody []byte, signatureHeader string) bool {
	if p == nil || p.client == nil {
		return false
	}
	return p.client.VerifySignature(rawBody, signatureHeader)
}

func (p *PaystackProvider) InitializeCheckout(ctx context.Context, req InitializeCheckoutRequest) (InitializeCheckoutResponse, error) {
	if !p.IsConfigured() {
		return InitializeCheckoutResponse{}, ErrProviderUnavailable
	}
	var env struct {
		Status  bool                       `json:"status"`
		Message string                     `json:"message"`
		Data    InitializeCheckoutResponse `json:"data"`
	}
	if _, err := p.client.DoJSON(ctx, http.MethodPost, "/transaction/initialize", req, &env); err != nil {
		if errors.Is(err, paystack.ErrUnavailable) {
			return InitializeCheckoutResponse{}, ErrProviderUnavailable
		}
		var apiErr *paystack.APIError
		if errors.As(err, &apiErr) {
			return InitializeCheckoutResponse{}, fmt.Errorf("paystack initialize failed: %s", apiErr.Message)
		}
		return InitializeCheckoutResponse{}, err
	}
	return env.Data, nil
}

func (p *PaystackProvider) VerifyTransaction(ctx context.Context, reference string) (VerifyTransactionResponse, error) {
	if !p.IsConfigured() {
		return VerifyTransactionResponse{}, ErrProviderUnavailable
	}
	var env struct {
		Status  bool                      `json:"status"`
		Message string                    `json:"message"`
		Data    VerifyTransactionResponse `json:"data"`
	}
	if _, err := p.client.DoJSON(ctx, http.MethodGet, "/transaction/verify/"+url.PathEscape(reference), nil, &env); err != nil {
		if errors.Is(err, paystack.ErrUnavailable) {
			return VerifyTransactionResponse{}, ErrProviderUnavailable
		}
		var apiErr *paystack.APIError
		if errors.As(err, &apiErr) {
			return VerifyTransactionResponse{}, fmt.Errorf("paystack verify failed: %s", apiErr.Message)
		}
		return VerifyTransactionResponse{}, err
	}
	return env.Data, nil
}

func (p *PaystackProvider) RefundTransaction(ctx context.Context, req RefundRequest) (RefundResponse, error) {
	if !p.IsConfigured() {
		return RefundResponse{}, ErrProviderUnavailable
	}
	var env struct {
		Status bool `json:"status"`
		Data   struct {
			ID     any    `json:"id"`
			Status string `json:"status"`
		} `json:"data"`
	}
	if _, err := p.client.DoJSON(ctx, http.MethodPost, "/refund", req, &env); err != nil {
		return RefundResponse{}, ErrProviderUnavailable
	}
	return RefundResponse{RefundRef: fmt.Sprintf("%v", env.Data.ID), Status: env.Data.Status}, nil
}

// SetSubscriptionRenewal updates a Paystack subscription using its subscription
// code and email token. A transaction reference cannot be used for this call.
func (p *PaystackProvider) SetSubscriptionRenewal(ctx context.Context, code, token string, enabled bool) error {
	if !p.IsConfigured() {
		return ErrProviderUnavailable
	}
	if !strings.HasPrefix(code, "SUB_") || strings.TrimSpace(token) == "" {
		return errors.New("paystack subscription code and token required")
	}
	path := "/subscription/disable"
	if enabled {
		path = "/subscription/enable"
	}
	var response struct {
		Status bool `json:"status"`
	}
	_, err := p.client.DoJSON(ctx, http.MethodPost, path, map[string]string{"code": code, "token": token}, &response)
	if err != nil {
		var providerErr *paystack.APIError
		if enabled && errors.As(err, &providerErr) && strings.Contains(strings.ToLower(providerErr.Message), "cannot be reactivated") {
			return ErrSubscriptionCannotResume
		}
		return err
	}
	if !response.Status {
		return errors.New("paystack did not confirm subscription renewal change")
	}
	return nil
}

// ChangeSubscriptionRenewal retrieves the current email token server-side
// so Rekordly does not have to keep it in subscription records.
func (p *PaystackProvider) ChangeSubscriptionRenewal(ctx context.Context, code string, enabled bool) error {
	if !p.IsConfigured() {
		return ErrProviderUnavailable
	}
	if !strings.HasPrefix(code, "SUB_") {
		return errors.New("paystack subscription code required")
	}
	var response struct {
		Status bool `json:"status"`
		Data   struct {
			Code  string `json:"subscription_code"`
			Token string `json:"email_token"`
		} `json:"data"`
	}
	_, err := p.client.DoJSON(ctx, http.MethodGet, "/subscription/"+url.PathEscape(code), nil, &response)
	if err != nil {
		return err
	}
	if !response.Status || response.Data.Code != code {
		return errors.New("paystack did not return the expected subscription")
	}
	return p.SetSubscriptionRenewal(ctx, code, response.Data.Token, enabled)
}

// PaystackInterval maps Rekordly's recurring billing intervals to Paystack plan intervals.
func PaystackInterval(interval string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(interval)) {
	case "monthly":
		return "monthly", true
	case "quarterly":
		return "quarterly", true
	case "half_yearly":
		return "biannually", true
	case "yearly", "annually":
		return "annually", true
	default:
		return "", false
	}
}

// CreateRecurringPlan creates a Paystack recurring plan and returns its PLN_ code.
func (p *PaystackProvider) CreateRecurringPlan(ctx context.Context, name, interval string, amount int64, currency string) (string, error) {
	if !p.IsConfigured() {
		return "", ErrProviderUnavailable
	}
	psInterval, ok := PaystackInterval(interval)
	if !ok || amount <= 0 {
		return "", errors.New("invalid recurring plan interval or amount")
	}
	payload := map[string]any{
		"name":     strings.TrimSpace(name),
		"interval": psInterval,
		"amount":   amount,
		"currency": strings.ToUpper(strings.TrimSpace(currency)),
	}
	var response struct {
		Status bool `json:"status"`
		Data   struct {
			Code string `json:"plan_code"`
		} `json:"data"`
	}
	_, err := p.client.DoJSON(ctx, http.MethodPost, "/plan", payload, &response)
	if err != nil {
		return "", err
	}
	if !response.Status || !strings.HasPrefix(response.Data.Code, "PLN_") {
		return "", errors.New("paystack did not return a valid plan_code")
	}
	return response.Data.Code, nil
}

// CheckRecurringPlan verifies the terms Paystack would charge when a
// subscription is initialized with the provider plan code.
func (p *PaystackProvider) CheckRecurringPlan(ctx context.Context, code string, amount int64, currency, interval string) error {
	if !p.IsConfigured() {
		return ErrProviderUnavailable
	}
	psInterval, ok := PaystackInterval(interval)
	if !strings.HasPrefix(code, "PLN_") || !ok {
		return errors.New("invalid recurring plan code or interval")
	}
	var response struct {
		Status bool `json:"status"`
		Data   struct {
			Code     string `json:"plan_code"`
			Amount   int64  `json:"amount"`
			Currency string `json:"currency"`
			Interval string `json:"interval"`
		} `json:"data"`
	}
	_, err := p.client.DoJSON(ctx, http.MethodGet, "/plan/"+url.PathEscape(code), nil, &response)
	if err != nil {
		return err
	}
	if !response.Status || response.Data.Code != code || response.Data.Amount != amount ||
		!strings.EqualFold(response.Data.Currency, currency) || response.Data.Interval != psInterval {
		return errors.New("paystack plan does not match the Rekordly catalog")
	}
	return nil
}

// FindCheckoutSubscription looks up the subscription created by a verified
// recurring payment. Paystack does not put its subscription code on the charge.
func (p *PaystackProvider) FindCheckoutSubscription(ctx context.Context, charge VerifyTransactionResponse, planCode string) (string, error) {
	if !p.IsConfigured() {
		return "", ErrProviderUnavailable
	}
	if charge.Plan.Code != planCode || charge.Plan.ID <= 0 || charge.Customer.ID <= 0 ||
		charge.Customer.Code == "" || charge.Authorization.Code == "" || charge.PaidAt.IsZero() {
		return "", nil
	}
	query := url.Values{
		"customer": {strconv.FormatInt(charge.Customer.ID, 10)},
		"plan":     {strconv.FormatInt(charge.Plan.ID, 10)},
		"perPage":  {"100"},
	}
	var response struct {
		Status bool `json:"status"`
		Data   []struct {
			Code        string    `json:"subscription_code"`
			CreatedAt   time.Time `json:"createdAt"`
			AmountMinor int64     `json:"amount"`
			Customer    struct {
				Code string `json:"customer_code"`
			} `json:"customer"`
			Authorization struct {
				Code string `json:"authorization_code"`
			} `json:"authorization"`
			Plan struct {
				Code     string `json:"plan_code"`
				Currency string `json:"currency"`
			} `json:"plan"`
		} `json:"data"`
		Meta struct {
			PageCount int `json:"pageCount"`
		} `json:"meta"`
	}
	_, err := p.client.DoJSON(ctx, http.MethodGet, "/subscription?"+query.Encode(), nil, &response)
	if err != nil {
		return "", err
	}
	if !response.Status || response.Meta.PageCount > 1 {
		return "", nil
	}
	var matched string
	for _, candidate := range response.Data {
		delta := candidate.CreatedAt.Sub(charge.PaidAt)
		if delta < -10*time.Second || delta > 10*time.Second ||
			candidate.Customer.Code != charge.Customer.Code || candidate.Authorization.Code != charge.Authorization.Code ||
			candidate.Plan.Code != planCode || candidate.AmountMinor != charge.AmountMinor ||
			!strings.EqualFold(candidate.Plan.Currency, charge.Currency) || !strings.HasPrefix(candidate.Code, "SUB_") {
			continue
		}
		if matched != "" {
			return "", nil
		}
		matched = candidate.Code
	}
	return matched, nil
}

// SubscriptionNextPayment returns Paystack's current date for a subscription.
func (p *PaystackProvider) SubscriptionNextPayment(ctx context.Context, code string) (time.Time, error) {
	if !p.IsConfigured() || !strings.HasPrefix(code, "SUB_") {
		return time.Time{}, ErrProviderUnavailable
	}
	var response struct {
		Status bool `json:"status"`
		Data   struct {
			Code            string    `json:"subscription_code"`
			NextPaymentDate time.Time `json:"next_payment_date"`
		} `json:"data"`
	}
	if _, err := p.client.DoJSON(ctx, http.MethodGet, "/subscription/"+url.PathEscape(code), nil, &response); err != nil {
		return time.Time{}, err
	}
	if !response.Status || response.Data.Code != code {
		return time.Time{}, ErrProviderUnavailable
	}
	return response.Data.NextPaymentDate, nil
}
