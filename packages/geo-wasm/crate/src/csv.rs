use wasm_bindgen::prelude::*;

/// Parse a CSV file from raw bytes, returning a flat Vec<f64> of [lat, lng, lat, lng, ...].
/// Detects columns from headers or by analyzing data. Validates coordinate ranges.
#[wasm_bindgen]
pub fn parse_csv_bytes(data: &[u8]) -> Vec<f64> {
    // Collect first 21 non-empty, non-comment lines for column detection
    let mut sample_lines: Vec<&[u8]> = Vec::with_capacity(21);
    let mut pos = 0;
    while sample_lines.len() < 21 && pos < data.len() {
        let line_start = pos;
        // Scan to newline
        while pos < data.len() && data[pos] != b'\n' {
            pos += 1;
        }
        let mut line_end = pos;
        // Strip \r
        if line_end > line_start && data[line_end - 1] == b'\r' {
            line_end -= 1;
        }
        // Advance past \n
        if pos < data.len() {
            pos += 1;
        }
        let line = &data[line_start..line_end];
        if line.is_empty() || line[0] == b'#' {
            continue;
        }
        sample_lines.push(line);
    }

    if sample_lines.is_empty() {
        web_sys::console::log_1(&"[WASM] parse_csv_bytes: no data lines found".into());
        return vec![];
    }

    // Detect columns
    let first_fields = split_line_fields(sample_lines[0]);
    let has_header = first_fields.iter().all(|f| is_likely_header(f));

    let (lat_col, lng_col) = if has_header {
        let from_headers = detect_columns_from_headers(&first_fields);
        match from_headers {
            Some(cols) => cols,
            None => {
                // Header detected but no lat/lng headers found — analyze data
                let data_lines = if sample_lines.len() > 1 { &sample_lines[1..] } else { &[] };
                analyze_column_types(data_lines).unwrap_or((0, 1))
            }
        }
    } else {
        // No header — analyze all sample lines
        analyze_column_types(&sample_lines).unwrap_or((0, 1))
    };

    let data_start_line = if has_header { 1 } else { 0 };

    // Parse all lines
    let mut result = Vec::with_capacity(sample_lines.len() * 2);
    let mut total_lines: usize = 0;
    let mut valid_points: usize = 0;
    let mut skipped: usize = 0;

    // Process sample lines we already collected (from data_start_line onward)
    for &line in &sample_lines[data_start_line..] {
        total_lines += 1;
        if let Some((lat, lng)) = parse_line_coords(line, lat_col, lng_col) {
            result.push(lat);
            result.push(lng);
            valid_points += 1;
        } else {
            skipped += 1;
        }
    }

    // Continue parsing the rest of the file from where we left off
    while pos < data.len() {
        let line_start = pos;
        while pos < data.len() && data[pos] != b'\n' {
            pos += 1;
        }
        let mut line_end = pos;
        if line_end > line_start && data[line_end - 1] == b'\r' {
            line_end -= 1;
        }
        if pos < data.len() {
            pos += 1;
        }
        let line = &data[line_start..line_end];
        if line.is_empty() || line[0] == b'#' {
            continue;
        }

        total_lines += 1;
        if let Some((lat, lng)) = parse_line_coords(line, lat_col, lng_col) {
            result.push(lat);
            result.push(lng);
            valid_points += 1;
        } else {
            skipped += 1;
        }
    }

    web_sys::console::log_1(
        &format!(
            "[WASM] parse_csv_bytes: {} total lines, {} valid points, {} skipped, lat_col={}, lng_col={}, header={}",
            total_lines, valid_points, skipped, lat_col, lng_col, has_header
        )
        .into(),
    );

    result
}

/// Parse lat/lng from a single line given column indices
fn parse_line_coords(line: &[u8], lat_col: usize, lng_col: usize) -> Option<(f64, f64)> {
    let max_col = lat_col.max(lng_col);
    let mut col = 0;
    let mut col_start = 0;
    let mut lat_slice: Option<&[u8]> = None;
    let mut lng_slice: Option<&[u8]> = None;

    for i in 0..=line.len() {
        let is_end = i == line.len();
        let is_comma = !is_end && line[i] == b',';

        if is_end || is_comma {
            if col == lat_col {
                lat_slice = Some(&line[col_start..i]);
            }
            if col == lng_col {
                lng_slice = Some(&line[col_start..i]);
            }
            col += 1;
            col_start = i + 1;
            if col > max_col {
                break;
            }

            // Skip opening quote in next field
            if is_comma && col_start < line.len() && line[col_start] == b'"' {
                col_start += 1;
            }
        }
    }

    let lat = parse_field_f64(lat_slice?)?;
    let lng = parse_field_f64(lng_slice?)?;

    if lat < -90.0 || lat > 90.0 || lng < -180.0 || lng > 180.0 {
        return None;
    }

    Some((lat, lng))
}

/// Parse a byte slice as f64, trimming whitespace and quotes
fn parse_field_f64(field: &[u8]) -> Option<f64> {
    // Trim whitespace and quotes from both ends
    let mut start = 0;
    let mut end = field.len();
    while start < end && (field[start] == b' ' || field[start] == b'\t' || field[start] == b'"') {
        start += 1;
    }
    while end > start
        && (field[end - 1] == b' ' || field[end - 1] == b'\t' || field[end - 1] == b'"')
    {
        end -= 1;
    }
    if start >= end {
        return None;
    }

    let trimmed = &field[start..end];
    // SAFETY: numeric characters are valid ASCII/UTF-8
    let s = unsafe { std::str::from_utf8_unchecked(trimmed) };
    s.parse::<f64>().ok().filter(|v| !v.is_nan())
}

/// Split a line by commas, handling quoted fields (skips quote bytes in output)
fn split_line_fields(line: &[u8]) -> Vec<&[u8]> {
    let mut fields = Vec::with_capacity(8);
    let mut start = 0;
    let mut in_quotes = false;

    for i in 0..line.len() {
        if line[i] == b'"' {
            in_quotes = !in_quotes;
        } else if line[i] == b',' && !in_quotes {
            fields.push(&line[start..i]);
            start = i + 1;
        }
    }
    fields.push(&line[start..]);

    fields
}

/// Detect lat/lng column indices from header field names
fn detect_columns_from_headers(fields: &[&[u8]]) -> Option<(usize, usize)> {
    let mut lat_col: Option<usize> = None;
    let mut lng_col: Option<usize> = None;

    for (i, field) in fields.iter().enumerate() {
        let lower = to_ascii_lowercase_trimmed(field);
        match lower.as_slice() {
            b"lat" | b"latitude" | b"y" => {
                if lat_col.is_none() {
                    lat_col = Some(i);
                }
            }
            b"lng" | b"lon" | b"longitude" | b"long" | b"x" => {
                if lng_col.is_none() {
                    lng_col = Some(i);
                }
            }
            _ => {}
        }
    }

    match (lat_col, lng_col) {
        (Some(lat), Some(lng)) => Some((lat, lng)),
        _ => None,
    }
}

/// Analyze sample data lines to find which columns are lat/lng
fn analyze_column_types(lines: &[&[u8]]) -> Option<(usize, usize)> {
    if lines.is_empty() {
        return None;
    }

    let first_fields = split_line_fields(lines[0]);
    let num_cols = first_fields.len();
    if num_cols < 2 {
        return None;
    }

    // For each column, count how many lines parse as valid lat/lng range values
    let sample_count = lines.len().min(20);
    let mut col_numeric = vec![0usize; num_cols];
    let mut col_lat_range = vec![0usize; num_cols];
    let mut col_lng_range = vec![0usize; num_cols];

    for &line in lines.iter().take(sample_count) {
        let fields = split_line_fields(line);
        for col in 0..num_cols.min(fields.len()) {
            if let Some(val) = parse_field_f64(fields[col]) {
                col_numeric[col] += 1;
                if val >= -90.0 && val <= 90.0 {
                    col_lat_range[col] += 1;
                }
                if val >= -180.0 && val <= 180.0 {
                    col_lng_range[col] += 1;
                }
            }
        }
    }

    // Find columns where all samples are numeric
    let all_numeric: Vec<usize> = (0..num_cols)
        .filter(|&col| col_numeric[col] == sample_count)
        .collect();

    if all_numeric.len() < 2 {
        // Fallback: first two columns
        return if num_cols >= 2 { Some((0, 1)) } else { None };
    }

    // Pick first column in lat range, then first other column in lng range
    let mut lat_col: Option<usize> = None;
    let mut lng_col: Option<usize> = None;

    for &col in &all_numeric {
        if lat_col.is_none() && col_lat_range[col] == sample_count {
            lat_col = Some(col);
        } else if lng_col.is_none() && col_lng_range[col] == sample_count && Some(col) != lat_col {
            lng_col = Some(col);
        }
    }

    // Fallback to first two numeric columns
    if lat_col.is_none() || lng_col.is_none() {
        lat_col = Some(all_numeric[0]);
        lng_col = Some(all_numeric[1]);
    }

    Some((lat_col.unwrap(), lng_col.unwrap()))
}

/// Check if a field looks like a header name (not data)
fn is_likely_header(field: &[u8]) -> bool {
    let trimmed = trim_whitespace_and_quotes(field);
    if trimmed.is_empty() {
        return false;
    }

    let lower = to_ascii_lowercase_trimmed(field);

    // Known headers
    const KNOWN: &[&[u8]] = &[
        b"lat", b"latitude", b"y",
        b"lng", b"lon", b"longitude", b"long", b"x",
        b"name", b"description", b"title", b"location",
        b"place", b"label", b"desc", b"city", b"country",
        b"address", b"point", b"spot",
    ];
    if KNOWN.iter().any(|k| *k == lower.as_slice()) {
        return true;
    }

    // If it parses as a number, it's data
    if parse_field_f64(field).is_some() {
        return false;
    }

    // Short alphabetic string → likely header
    if trimmed.len() <= 20 && trimmed.iter().all(|&b| b.is_ascii_alphabetic() || b == b'_' || b == b' ') {
        return true;
    }

    false
}

/// Lowercase + trim whitespace/quotes from a field
fn to_ascii_lowercase_trimmed(field: &[u8]) -> Vec<u8> {
    let trimmed = trim_whitespace_and_quotes(field);
    trimmed.iter().map(|b| b.to_ascii_lowercase()).collect()
}

/// Trim whitespace and quote characters from both ends
fn trim_whitespace_and_quotes(field: &[u8]) -> &[u8] {
    let mut start = 0;
    let mut end = field.len();
    while start < end && (field[start] == b' ' || field[start] == b'\t' || field[start] == b'"') {
        start += 1;
    }
    while end > start
        && (field[end - 1] == b' ' || field[end - 1] == b'\t' || field[end - 1] == b'"')
    {
        end -= 1;
    }
    &field[start..end]
}
