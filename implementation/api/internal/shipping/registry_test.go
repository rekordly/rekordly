package shipping

import (
	"context"
	"testing"
)

func TestShippingRegistry_ShipbubbleAndManualDispatch(t *testing.T) {
	reg := NewRegistry()
	reg.Register("shipbubble", NewShipbubbleClient("", 0))
	reg.Register("manual", NewManualClient())

	key, _, err := reg.Default()
	if err != nil || key != "shipbubble" {
		t.Fatalf("expected default shipbubble, got %q (%v)", key, err)
	}

	manual, ok := reg.Get("manual")
	if !ok {
		t.Fatal("expected manual shipping client to be registered")
	}
	addr, err := manual.ValidateAddress(context.Background(), "", AddressInput{Address: "14 Allen Ave, Ikeja, Lagos"})
	if err != nil || addr.Formatted != "14 Allen Ave, Ikeja, Lagos" {
		t.Fatalf("unexpected manual validate result: %+v (%v)", addr, err)
	}
	label, err := manual.CreateLabel(context.Background(), "", LabelRequest{RequestToken: "req-1"})
	if err != nil || label.TrackingNumber == "" {
		t.Fatalf("expected manual tracking number, got %+v (%v)", label, err)
	}
	if statuses := reg.Statuses(); len(statuses) != 2 {
		t.Fatalf("expected 2 shipping providers, got %d", len(statuses))
	}
}
