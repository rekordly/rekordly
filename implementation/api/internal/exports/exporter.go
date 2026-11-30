package exports

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"strings"
	"sync"
)

var ErrFormatNotFound = errors.New("EXPORT_FORMAT_NOT_FOUND")

type ReportDataset struct {
	Title   string            `json:"title"`
	Headers []string          `json:"headers"`
	Rows    [][]string        `json:"rows"`
	Meta    map[string]string `json:"meta,omitempty"`
}

type ExportedFile struct {
	Format      string
	ContentType string
	Extension   string
	Bytes       []byte
}

// ReportExporter is the pluggable interface for financial/tax report export formats (csv, json, pdf, xlsx).
type ReportExporter interface {
	Format() string
	ContentType() string
	Extension() string
	Export(ds ReportDataset) (ExportedFile, error)
}

type FormatStatus struct {
	Format      string `json:"format"`
	ContentType string `json:"content_type"`
	Enabled     bool   `json:"enabled"`
}

type Registry struct {
	mu        sync.RWMutex
	exporters map[string]ReportExporter
	order     []string
}

func NewRegistry(exporters ...ReportExporter) *Registry {
	r := &Registry{exporters: make(map[string]ReportExporter)}
	for _, e := range exporters {
		r.Register(e)
	}
	return r
}

func (r *Registry) Register(e ReportExporter) {
	if e == nil {
		return
	}
	fmtKey := strings.ToLower(strings.TrimSpace(e.Format()))
	if fmtKey == "" {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.exporters[fmtKey]; !exists {
		r.order = append(r.order, fmtKey)
	}
	r.exporters[fmtKey] = e
}

func (r *Registry) Export(format string, ds ReportDataset) (ExportedFile, error) {
	r.mu.RLock()
	e, ok := r.exporters[strings.ToLower(strings.TrimSpace(format))]
	r.mu.RUnlock()
	if !ok {
		return ExportedFile{}, ErrFormatNotFound
	}
	return e.Export(ds)
}

func (r *Registry) Statuses() []FormatStatus {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]FormatStatus, 0, len(r.order))
	for _, k := range r.order {
		e := r.exporters[k]
		out = append(out, FormatStatus{Format: k, ContentType: e.ContentType(), Enabled: true})
	}
	return out
}

// CSVExporter renders formula-injection-safe CSV exports.
type CSVExporter struct{}

func NewCSVExporter() *CSVExporter      { return &CSVExporter{} }
func (c *CSVExporter) Format() string   { return "csv" }
func (c *CSVExporter) ContentType() string { return "text/csv; charset=utf-8" }
func (c *CSVExporter) Extension() string   { return "csv" }

func neutralizeFormula(cell string) string {
	trimmed := strings.TrimLeft(cell, " \t")
	if len(trimmed) > 0 {
		switch trimmed[0] {
		case '=', '+', '-', '@':
			return "'" + cell
		}
	}
	return cell
}

func (c *CSVExporter) Export(ds ReportDataset) (ExportedFile, error) {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	if len(ds.Headers) > 0 {
		safeHeaders := make([]string, len(ds.Headers))
		for i, h := range ds.Headers {
			safeHeaders[i] = neutralizeFormula(h)
		}
		if err := w.Write(safeHeaders); err != nil {
			return ExportedFile{}, err
		}
	}
	for _, row := range ds.Rows {
		safeRow := make([]string, len(row))
		for i, cell := range row {
			safeRow[i] = neutralizeFormula(cell)
		}
		if err := w.Write(safeRow); err != nil {
			return ExportedFile{}, err
		}
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return ExportedFile{}, err
	}
	return ExportedFile{
		Format:      c.Format(),
		ContentType: c.ContentType(),
		Extension:   c.Extension(),
		Bytes:       buf.Bytes(),
	}, nil
}

// JSONExporter renders structured JSON report exports.
type JSONExporter struct{}

func NewJSONExporter() *JSONExporter        { return &JSONExporter{} }
func (j *JSONExporter) Format() string      { return "json" }
func (j *JSONExporter) ContentType() string { return "application/json; charset=utf-8" }
func (j *JSONExporter) Extension() string   { return "json" }

func (j *JSONExporter) Export(ds ReportDataset) (ExportedFile, error) {
	raw, err := json.MarshalIndent(ds, "", "  ")
	if err != nil {
		return ExportedFile{}, err
	}
	return ExportedFile{
		Format:      j.Format(),
		ContentType: j.ContentType(),
		Extension:   j.Extension(),
		Bytes:       raw,
	}, nil
}
