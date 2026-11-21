package finance

import (
	"encoding/json"
	"errors"
	"testing"
)

func TestNormalizePaymentCharges(t *testing.T) {
	charges, total, err := normalizePaymentCharges([]PaymentChargeInput{
		{Label: "Transfer fee", CategoryKey: "bank_charges", Amount: "26.88", Vat: "1.88"},
		{Label: "Stamp duty", CategoryKey: "stamp_duty", Amount: "50"},
	}, 2)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(charges) != 2 || total != 7688 {
		t.Fatalf("got %d charges, total %d; want 2 and 7688", len(charges), total)
	}
	if charges[0].vatMinor != 188 || charges[1].categoryKey != "stamp_duty" {
		t.Fatalf("unexpected charge values: %+v", charges)
	}

	bad := [][]PaymentChargeInput{
		{{Label: "", Amount: "10"}},
		{{Label: "Fee", Amount: "0"}},
		{{Label: "Fee", Amount: "10", Vat: "11"}},
		{{Label: "Fee", Amount: "10", CategoryKey: "groceries"}},
	}
	for i, in := range bad {
		if _, _, err := normalizePaymentCharges(in, 2); !errors.Is(err, ErrChargeInvalid) {
			t.Errorf("case %d: want ErrChargeInvalid, got %v", i, err)
		}
	}

	many := make([]PaymentChargeInput, maxChargesPerPayment+1)
	for i := range many {
		many[i] = PaymentChargeInput{Label: "Fee", Amount: "1"}
	}
	if _, _, err := normalizePaymentCharges(many, 2); !errors.Is(err, ErrTooManyCharges) {
		t.Errorf("want ErrTooManyCharges, got %v", err)
	}
}

func TestParseChargePresetInput(t *testing.T) {
	f, err := parseChargePresetInput(ChargePresetInput{
		Name: "Transfer fee", Kind: "tiered", Direction: "money_out", AddVat: true,
		Tiers:        []ChargeTierInput{{UpTo: "5000", Amount: "10"}, {UpTo: "50000", Amount: "25"}, {Amount: "50"}},
		AccountTypes: []string{"bank", "nonsense"},
	}, 2)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var tiers []ChargeTier
	if err := json.Unmarshal(f.tiers, &tiers); err != nil {
		t.Fatal(err)
	}
	if len(tiers) != 3 || *tiers[0].UpToMinor != 500000 || tiers[2].UpToMinor != nil || tiers[2].AmountMinor != 5000 {
		t.Fatalf("unexpected tiers: %+v", tiers)
	}
	if len(f.accountTypes) != 1 || f.accountTypes[0] != "bank" {
		t.Fatalf("unknown account types should be dropped: %v", f.accountTypes)
	}

	p, err := parseChargePresetInput(ChargePresetInput{Name: "Card fee", Kind: "percent", Direction: "money_in", Percent: "1.5", Cap: "2000"}, 2)
	if err != nil || p.percentBps != 150 || !p.cap.Valid || p.cap.Int64 != 200000 {
		t.Fatalf("percent preset parsed wrong: %+v, %v", p, err)
	}

	if _, err := parseChargePresetInput(ChargePresetInput{Name: "Bad", Kind: "tiered", Direction: "money_out",
		Tiers: []ChargeTierInput{{Amount: "10"}, {UpTo: "100", Amount: "20"}}}, 2); err == nil {
		t.Error("a band with no limit must be the last one")
	}
}

func TestParseWorkspaceTaxInput(t *testing.T) {
	f, err := parseWorkspaceTaxInput(WorkspaceTaxInput{Name: "VAT", TaxType: "vat", AmountType: "percent", Rate: "7.5"}, 2)
	if err != nil || f.rateBps != 750 || f.appliesTo != "both" || f.classification != "taxable" {
		t.Fatalf("vat parsed wrong: %+v, %v", f, err)
	}
	f, err = parseWorkspaceTaxInput(WorkspaceTaxInput{Name: "State levy", TaxType: "levy", AmountType: "fixed", Fixed: "100", AppliesTo: "sales"}, 2)
	if err != nil || f.fixed != 10000 || f.appliesTo != "sales" {
		t.Fatalf("fixed tax parsed wrong: %+v, %v", f, err)
	}
	if _, err := parseWorkspaceTaxInput(WorkspaceTaxInput{Name: "X", AmountType: "percent", Rate: "abc"}, 2); !errors.Is(err, ErrTaxInput) {
		t.Errorf("want ErrTaxInput for a bad rate, got %v", err)
	}
}
