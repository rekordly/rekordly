package payments

import (
	"context"
	"net/http"
	"testing"
)

type fakePaymentProvider struct {
	key            string
	virtualAccount bool
	card           bool
}

func (f fakePaymentProvider) Key() string { return f.key }
func (f fakePaymentProvider) SupportsMethod(m string) bool {
	if m == "virtual_account" {
		return f.virtualAccount
	}
	if m == "card" {
		return f.card
	}
	return false
}
func (f fakePaymentProvider) CreateSubaccount(_ context.Context, _ MerchantPayoutAccount) (SubaccountRef, error) {
	return SubaccountRef{}, nil
}
func (f fakePaymentProvider) ResolveBankAccount(_ context.Context, _, _ string) (string, error) {
	return "", nil
}
func (f fakePaymentProvider) ListBanks(_ context.Context) ([]Bank, error) { return nil, nil }
func (f fakePaymentProvider) CreateOrderVirtualAccount(_ context.Context, _ OrderPaymentRequest) (VirtualAccount, error) {
	return VirtualAccount{}, nil
}
func (f fakePaymentProvider) InitializeCardCheckout(_ context.Context, _ OrderPaymentRequest) (CheckoutURL, error) {
	return CheckoutURL{}, nil
}
func (f fakePaymentProvider) VerifyWebhook(_ []byte, _ http.Header) (Event, error) {
	return Event{}, nil
}
func (f fakePaymentProvider) VerifyTransaction(_ context.Context, _ string) (PaymentResult, error) {
	return PaymentResult{}, nil
}

func TestPaymentsRegistry_MethodAndCurrencyRouting(t *testing.T) {
	reg := NewRegistry()
	reg.Register(fakePaymentProvider{key: "paystack", virtualAccount: false, card: true}, "NGN", "USD")
	reg.Register(fakePaymentProvider{key: "squad", virtualAccount: true, card: true}, "NGN")

	p, err := reg.ForMethod("virtual_account", "NGN")
	if err != nil || p.Key() != "squad" {
		t.Fatalf("expected squad for NGN virtual_account, got %v (%v)", p, err)
	}
	p, err = reg.ForMethod("card", "USD")
	if err != nil || p.Key() != "paystack" {
		t.Fatalf("expected paystack for USD card, got %v (%v)", p, err)
	}
	if _, err := reg.ForMethod("virtual_account", "USD"); err != ErrProviderNotFound {
		t.Fatalf("expected ErrProviderNotFound for USD virtual_account, got %v", err)
	}
}
