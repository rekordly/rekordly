package billing

import (
	"context"
	"testing"
)

type fakeBillingProvider struct {
	configured bool
}

func (f fakeBillingProvider) IsConfigured() bool { return f.configured }
func (f fakeBillingProvider) InitializeCheckout(_ context.Context, _ InitializeCheckoutRequest) (InitializeCheckoutResponse, error) {
	return InitializeCheckoutResponse{}, nil
}
func (f fakeBillingProvider) VerifyTransaction(_ context.Context, _ string) (VerifyTransactionResponse, error) {
	return VerifyTransactionResponse{}, nil
}
func (f fakeBillingProvider) RefundTransaction(_ context.Context, _ RefundRequest) (RefundResponse, error) {
	return RefundResponse{}, nil
}
func (f fakeBillingProvider) VerifyWebhookSignature(_ []byte, _ string) bool { return true }

func TestBillingRegistry_CurrencyRoutingAndStatuses(t *testing.T) {
	reg := NewRegistry()
	reg.Register("paystack", fakeBillingProvider{configured: true}, "NGN", "GHS")
	reg.Register("stripe", fakeBillingProvider{configured: true}, "USD", "GBP")
	reg.Register("flutterwave", fakeBillingProvider{configured: false}, "KES")

	key, _, err := reg.ForCurrency("NGN")
	if err != nil || key != "paystack" {
		t.Fatalf("expected paystack for NGN, got %q (%v)", key, err)
	}
	key, _, err = reg.ForCurrency("usd")
	if err != nil || key != "stripe" {
		t.Fatalf("expected stripe for USD, got %q (%v)", key, err)
	}
	key, _, err = reg.ForCurrency("KES")
	if err != nil || key != "flutterwave" {
		t.Fatalf("expected flutterwave fallback for KES, got %q (%v)", key, err)
	}
	if statuses := reg.Statuses(); len(statuses) != 3 {
		t.Fatalf("expected 3 gateway statuses, got %d", len(statuses))
	}
}
