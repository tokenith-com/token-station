package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"strconv"
	"strings"
	"unicode"
)

type customerReportSheet struct {
	Name string
	Rows [][]string
}

func reportCell(value string) string {
	return strings.Map(func(r rune) rune {
		if r == 9 || r == 10 || r == 13 || r >= 32 {
			return r
		}
		return -1
	}, value)
}
func reportCSVCell(value string) string {
	trimmed := strings.TrimLeftFunc(value, unicode.IsSpace)
	if trimmed != "" && strings.ContainsRune("=+-@", rune(trimmed[0])) {
		return "'" + value
	}
	return value
}
func reportColumn(index int) string {
	value := ""
	for index++; index > 0; index = (index - 1) / 26 {
		value = string(rune('A'+(index-1)%26)) + value
	}
	return value
}
func xmlText(value string) string {
	var buffer bytes.Buffer
	_ = xml.EscapeText(&buffer, []byte(reportCell(value)))
	return buffer.String()
}

// A ledger extract contains typed strings, not formulas or external references.
// Decimal strings and identifiers therefore survive Excel's 15-digit limit.
func customerReportWorkbook(sheets []customerReportSheet) ([]byte, error) {
	var buffer bytes.Buffer
	archive := zip.NewWriter(&buffer)
	add := func(name, body string) error {
		entry, err := archive.Create(name)
		if err != nil {
			return err
		}
		_, err = io.WriteString(entry, body)
		return err
	}
	content := `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
	workbook := `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>`
	relationships := `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
	for index, sheet := range sheets {
		id := strconv.Itoa(index + 1)
		content += `<Override PartName="/xl/worksheets/sheet` + id + `.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
		workbook += `<sheet name="` + xmlText(sheet.Name) + `" sheetId="` + id + `" r:id="rId` + id + `"/>`
		relationships += `<Relationship Id="rId` + id + `" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet` + id + `.xml"/>`
		var data strings.Builder
		data.WriteString(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="40" width="24" customWidth="1"/></cols><sheetData>`)
		for rowIndex, row := range sheet.Rows {
			data.WriteString(`<row r="` + strconv.Itoa(rowIndex+1) + `">`)
			for column, value := range row {
				style := "0"
				if rowIndex == 0 {
					style = "1"
				}
				data.WriteString(`<c r="` + reportColumn(column) + strconv.Itoa(rowIndex+1) + `" s="` + style + `" t="inlineStr"><is><t xml:space="preserve">` + xmlText(value) + `</t></is></c>`)
			}
			data.WriteString(`</row>`)
		}
		data.WriteString(`</sheetData>`)
		if len(sheet.Rows) > 1 && len(sheet.Rows[0]) > 1 {
			data.WriteString(`<autoFilter ref="A1:` + reportColumn(len(sheet.Rows[0])-1) + strconv.Itoa(len(sheet.Rows)) + `"/>`)
		}
		data.WriteString(`</worksheet>`)
		if err := add("xl/worksheets/sheet"+id+".xml", data.String()); err != nil {
			return nil, err
		}
	}
	relationships += `<Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
	for name, body := range map[string]string{
		"[Content_Types].xml": content + `</Types>`, "xl/workbook.xml": workbook + `</sheets></workbook>`, "xl/_rels/workbook.xml.rels": relationships,
		"_rels/.rels":   `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		"xl/styles.xml": `<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`,
	} {
		if err := add(name, body); err != nil {
			return nil, err
		}
	}
	if err := archive.Close(); err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}
func (s *GormStore) customerReportArtifact(ctx context.Context, job customerReportJob, locale, format string) ([]byte, string, error) {
	sheets, err := s.customerReportSheets(ctx, job, locale)
	if err != nil {
		return nil, "", err
	}
	if job.RowCount > 5000 {
		format = "zip"
	}
	if format != "zip" {
		data, err := customerReportWorkbook(sheets)
		return data, "xlsx", err
	}
	summary := append(append([]customerReportSheet{}, sheets[:4]...), sheets[len(sheets)-1])
	workbook, err := customerReportWorkbook(summary)
	if err != nil {
		return nil, "", err
	}
	var buffer bytes.Buffer
	archive := zip.NewWriter(&buffer)
	entry, err := archive.Create("summary.xlsx")
	if err != nil {
		return nil, "", err
	}
	if _, err = entry.Write(workbook); err != nil {
		return nil, "", err
	}
	for _, sheet := range sheets[4:6] {
		entry, err = archive.Create(sheet.Name + ".csv")
		if err != nil {
			return nil, "", err
		}
		if _, err = entry.Write([]byte{0xef, 0xbb, 0xbf}); err != nil {
			return nil, "", err
		}
		writer := csv.NewWriter(entry)
		for _, row := range sheet.Rows {
			safe := make([]string, len(row))
			for i, value := range row {
				safe[i] = reportCSVCell(value)
			}
			if err = writer.Write(safe); err != nil {
				return nil, "", err
			}
		}
		writer.Flush()
		if err = writer.Error(); err != nil {
			return nil, "", err
		}
	}
	if err = archive.Close(); err != nil {
		return nil, "", err
	}
	if buffer.Len() > 64<<20 {
		return nil, "", fmt.Errorf("report artifact exceeds bounded storage")
	}
	return buffer.Bytes(), "zip", nil
}
func reportDecodeDetail(payload string) (customerReportDetail, error) {
	var row customerReportDetail
	err := json.Unmarshal([]byte(payload), &row)
	return row, err
}
