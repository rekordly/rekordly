package shipping

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// ManualClient implements shipping.Client for merchant self-dispatch / local rider delivery
// without requiring an external courier API key.
type ManualClient struct{}

func NewManualClient() *ManualClient { return &ManualClient{} }

func (m *ManualClient) ValidateAddress(_ context.Context, _ string, in AddressInput) (ValidatedAddress, error) {
	formatted := strings.TrimSpace(in.Address)
	if formatted == "" {
		return ValidatedAddress{}, fmt.Errorf("address is required")
	}
	return ValidatedAddress{AddressCode: 1, Formatted: formatted}, nil
}

func (m *ManualClient) ListCouriers(_ context.Context, _ string) ([]CourierInfo, error) {
	return []CourierInfo{
		{CourierID: "manual", ServiceCode: "manual_dispatch", Name: "Manual / Local Rider Dispatch", Status: "active"},
	}, nil
}

func (m *ManualClient) FetchRates(_ context.Context, _ string, _ RateRequest) (RatesResponse, error) {
	return RatesResponse{
		RequestToken: fmt.Sprintf("manual-%d", time.Now().UnixNano()),
		ExpiresAt:    time.Now().Add(24 * time.Hour),
		Couriers: []CourierRate{
			{
				CourierID:    "manual",
				ServiceCode:  "manual_dispatch",
				CourierName:  "Manual / Local Rider Dispatch",
				TotalMinor:   0,
				EstimateText: "Arranged directly by merchant",
				Currency:     "NGN",
			},
		},
	}, nil
}

func (m *ManualClient) CreateLabel(_ context.Context, _ string, req LabelRequest) (ShipmentLabel, error) {
	tracking := fmt.Sprintf("MAN-%d", time.Now().UnixNano()%100000000)
	return ShipmentLabel{
		OrderID:        req.RequestToken,
		TrackingNumber: tracking,
		CourierName:    "Manual / Local Rider Dispatch",
		Status:         "pending",
	}, nil
}

func (m *ManualClient) VerifyWebhook(_ string, _ []byte, _ http.Header) (WebhookEvent, error) {
	return WebhookEvent{}, ErrProviderUnavailable
}
