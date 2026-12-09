use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::CoreError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EmmetNode {
    pub name: String,
    pub children: Vec<EmmetNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EmmetAnalysis {
    pub new_count: usize,
    pub existing_count: usize,
    pub total_count: usize,
}

/// Parses Emmet-style folder creation expressions (`>`, `+`, `*N`, `$`/`$$`, `()`).
/// Direct Rust port of `vVaultNew/utils/folderEmmetParser.ts`.
pub fn parse_folder_emmet(emmet: &str) -> Result<Vec<EmmetNode>, CoreError> {
    let sanitized = emmet.trim();
    if sanitized.is_empty() {
        return Ok(vec![]);
    }
    let mut level = 0i32;
    for ch in sanitized.chars() {
        match ch {
            '(' => level += 1,
            ')' => {
                level -= 1;
                if level < 0 {
                    return Err(CoreError::Validation("unbalanced closing parenthesis in Emmet expression".into()));
                }
            }
            _ => {}
        }
    }
    if level != 0 {
        return Err(CoreError::Validation("unbalanced parentheses in Emmet expression".into()));
    }

    // Support multiline expressions by joining lines with `+` at top level when multiline
    let mut all_roots = Vec::new();
    for line in sanitized.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        all_roots.extend(parse_internal(trimmed)?);
    }
    Ok(all_roots)
}

fn parse_internal(emmet: &str) -> Result<Vec<EmmetNode>, CoreError> {
    let mut parts = Vec::new();
    let mut buf = String::new();
    let mut level = 0i32;
    for ch in emmet.chars() {
        match ch {
            '(' => {
                level += 1;
                buf.push(ch);
            }
            ')' => {
                level -= 1;
                buf.push(ch);
            }
            '>' if level == 0 => {
                parts.push(buf.trim().to_string());
                buf.clear();
            }
            _ => buf.push(ch),
        }
    }
    parts.push(buf.trim().to_string());

    let trimmed: Vec<String> = parts.into_iter().filter(|s| !s.is_empty()).collect();
    if trimmed.is_empty() {
        return Ok(vec![]);
    }

    let mut root_nodes = process_sibling_part(&trimmed[0])?;
    for child_part in &trimmed[1..] {
        let children_template = process_sibling_part(child_part)?;
        if children_template.is_empty() {
            continue;
        }
        append_to_leaves(&mut root_nodes, &children_template);
    }
    Ok(root_nodes)
}

fn append_to_leaves(nodes: &mut [EmmetNode], template: &[EmmetNode]) {
    for node in nodes {
        if node.children.is_empty() {
            node.children.extend(template.iter().cloned());
        } else {
            append_to_leaves(&mut node.children, template);
        }
    }
}

fn process_sibling_part(part: &str) -> Result<Vec<EmmetNode>, CoreError> {
    let mut siblings = Vec::new();
    let mut buf = String::new();
    let mut level = 0i32;
    for ch in part.chars() {
        match ch {
            '(' => {
                level += 1;
                buf.push(ch);
            }
            ')' => {
                level -= 1;
                buf.push(ch);
            }
            '+' if level == 0 => {
                siblings.push(buf.trim().to_string());
                buf.clear();
            }
            _ => buf.push(ch),
        }
    }
    siblings.push(buf.trim().to_string());

    let mut out = Vec::new();
    for s in siblings {
        if !s.is_empty() {
            out.extend(process_multiplier_part(&s)?);
        }
    }
    Ok(out)
}

fn process_multiplier_part(part: &str) -> Result<Vec<EmmetNode>, CoreError> {
    let (base, count) = split_multiplier(part);

    let base_nodes = if base.starts_with('(') && base.ends_with(')') {
        let inner = &base[1..base.len() - 1];
        parse_internal(inner)?
    } else {
        vec![EmmetNode {
            name: base.to_string(),
            children: vec![],
        }]
    };

    let mut result = Vec::new();
    for i in 1..=count {
        let mut cloned = base_nodes.clone();
        renumber_nodes(&mut cloned, i);
        result.extend(cloned);
    }
    Ok(result)
}

fn split_multiplier(part: &str) -> (&str, usize) {
    if let Some(star_pos) = part.rfind('*') {
        let after = &part[star_pos + 1..];
        if !after.is_empty() && after.chars().all(|c| c.is_ascii_digit()) {
            let count = after.parse::<usize>().unwrap_or(1).max(1);
            return (part[..star_pos].trim(), count);
        }
    }
    (part.trim(), 1)
}

fn renumber_nodes(nodes: &mut [EmmetNode], index: usize) {
    for node in nodes {
        if node.name.contains('$') {
            node.name = replace_dollar_runs(&node.name, index);
        }
        if !node.children.is_empty() {
            renumber_nodes(&mut node.children, index);
        }
    }
}

fn replace_dollar_runs(input: &str, index: usize) -> String {
    let mut out = String::with_capacity(input.len() + 4);
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '$' {
            let mut width = 1usize;
            while chars.peek() == Some(&'$') {
                chars.next();
                width += 1;
            }
            out.push_str(&format!("{index:0width$}"));
        } else {
            out.push(ch);
        }
    }
    out
}

pub fn analyze_emmet_tree(nodes: &[EmmetNode], existing_paths: &[String]) -> EmmetAnalysis {
    let existing_norm: HashSet<String> = existing_paths
        .iter()
        .map(|p| normalize_folder_path(p))
        .collect();
    let (new_count, existing_count) = analyze_recursive(nodes, &existing_norm, "");
    EmmetAnalysis {
        new_count,
        existing_count,
        total_count: new_count + existing_count,
    }
}

pub fn normalize_folder_path(path: &str) -> String {
    path.chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn analyze_recursive(
    nodes: &[EmmetNode],
    existing_norm: &HashSet<String>,
    parent_path: &str,
) -> (usize, usize) {
    let mut new_count = 0usize;
    let mut existing_count = 0usize;
    for node in nodes {
        let cur_path = if parent_path.is_empty() {
            node.name.clone()
        } else {
            format!("{parent_path}/{}", node.name)
        };
        if existing_norm.contains(&normalize_folder_path(&cur_path)) {
            existing_count += 1;
        } else {
            new_count += 1;
        }
        let (cn, ce) = analyze_recursive(&node.children, existing_norm, &cur_path);
        new_count += cn;
        existing_count += ce;
    }
    (new_count, existing_count)
}
