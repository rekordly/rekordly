package finance

import (
	"testing"

	"github.com/rekordly/rekordly-api/internal/auth"
)

func TestModuleDefaults(t *testing.T) {
	cases := []struct {
		kind, businessType, key string
		want                    bool
	}{
		{"business", "service", "pos", false},
		{"business", "service", "purchases", true},
		{"business", "service", "jobs", true},
		{"business", "service", "quotations", true},
		{"business", "retail", "pos", true},
		{"business", "retail", "stock", true},
		{"business", "retail", "store", false},
		{"business", "retail", "quotations", false},
		{"business", "online_seller", "pos", true},
		{"business", "online_seller", "store", true},
		{"business", "online_seller", "quotations", false},
		{"business", "wholesale", "procurement", true},
		{"business", "wholesale", "quotations", true},
		// Older or missing business types keep every module, as before modules existed.
		{"business", "small_business", "accounting", true},
		{"business", "general_business", "quotations", true},
		{"business", "", "store", true},
		{"personal", "", "loans", true},
	}
	for _, tc := range cases {
		if got := moduleDefault(tc.kind, tc.businessType, tc.key); got != tc.want {
			t.Errorf("moduleDefault(%q, %q, %q) = %v, want %v", tc.kind, tc.businessType, tc.key, got, tc.want)
		}
	}
}

func TestModuleCatalogKnowsEveryBusinessTypeModule(t *testing.T) {
	for businessType, keys := range auth.BusinessTypeModuleDefaults() {
		for _, key := range keys {
			if !isKnownModule("business", key) {
				t.Errorf("business type %q starts with %q, which is not in the catalog", businessType, key)
			}
		}
	}
	if !isKnownModule("business", "quotations") {
		t.Error("quotations should be a known business module")
	}
	if isKnownModule("personal", "quotations") {
		t.Error("quotations should not be a personal module")
	}
	if isKnownModule("personal", "pos") {
		t.Error("pos should not be a personal module")
	}
}
