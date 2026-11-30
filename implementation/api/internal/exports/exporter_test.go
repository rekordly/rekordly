package exports

import (
	"strings"
	"testing"
)

func TestExporterRegistry_CSVFormulaSafetyAndJSON(t *testing.T) {
	reg := NewRegistry(NewCSVExporter(), NewJSONExporter())
	ds := ReportDataset{
		Title:   "Trial Balance",
		Headers: []string{"Account", "Amount"},
		Rows:    [][]string{{"=CMD|'/C calc'!A0", "15000"}},
	}

	csvFile, err := reg.Export("csv", ds)
	if err != nil {
		t.Fatalf("csv export failed: %v", err)
	}
	if !strings.Contains(string(csvFile.Bytes), "'=CMD") {
		t.Fatalf("expected formula injection to be neutralized, got: %s", string(csvFile.Bytes))
	}

	jsonFile, err := reg.Export("json", ds)
	if err != nil || !strings.Contains(string(jsonFile.Bytes), `"Trial Balance"`) {
		t.Fatalf("json export failed: %v", err)
	}

	if _, err := reg.Export("xlsx", ds); err != ErrFormatNotFound {
		t.Fatalf("expected ErrFormatNotFound for unregistered format, got %v", err)
	}
}
