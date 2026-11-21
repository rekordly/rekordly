package finance

import "testing"

func TestModuleDefaults(t *testing.T) {
	cases := []struct {
		kind, businessType, key string
		want                    bool
	}{
		{"business", "service", "pos", false},
		{"business", "service", "purchases", true},
		{"business", "retail", "pos", true},
		{"business", "retail", "store", false},
		{"business", "online_seller", "pos", true},
		{"business", "online_seller", "store", true},
		{"business", "wholesale", "procurement", true},
		// Older or missing business types keep every module, as before modules existed.
		{"business", "small_business", "accounting", true},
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
	for businessType, keys := range businessTypeModules {
		for _, key := range keys {
			if !isKnownModule("business", key) {
				t.Errorf("business type %q starts with %q, which is not in the catalog", businessType, key)
			}
		}
	}
	if isKnownModule("personal", "pos") {
		t.Error("pos should not be a personal module")
	}
}
