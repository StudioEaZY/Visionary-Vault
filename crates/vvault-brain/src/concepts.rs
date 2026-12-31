//! Zero-AI, compile-time Creative Concept Graph for last-resort search fallback.
//!
//! Only invoked by `vvault-core` when primary search lanes (exact, typo-fuzzy,
//! trigram, and semantic when available) return fewer hits than a low threshold.
//! Every result added solely by this module is marked as low confidence in the UI.

use std::collections::{HashMap, HashSet};

/// Parent concept domains bridging concrete terms to broader creative vocabulary.
struct ConceptDomain {
    id: &'static str,
    /// Core concept terms inside this domain. Ranked highest when matched.
    terms: &'static [&'static str],
    /// Secondary bridge terms pulled in after core terms for very sparse libraries.
    bridges: &'static [&'static str],
}

const CONCEPT_DOMAINS: &[ConceptDomain] = &[
    // Humanoids / Figures / Anatomy / Characters
    ConceptDomain {
        id: "humanoid",
        terms: &[
            "humanoid", "human", "figure", "person", "people", "woman", "female", "girl",
            "lady", "man", "male", "boy", "guy", "character", "angel", "demon", "elf",
            "fairy", "warrior", "knight", "mage", "hero", "cyborg", "android", "statue",
            "mannequin", "dancer", "athlete", "model", "child", "elder", "couple", "crowd",
            "silhouette", "biped", "avatar",
        ],
        bridges: &["portrait", "anatomy", "body", "pose", "gesture", "fashion", "outfit"],
    },
    ConceptDomain {
        id: "anatomy",
        terms: &[
            "anatomy", "body", "torso", "face", "head", "portrait", "bust", "profile",
            "hand", "hands", "arm", "leg", "foot", "feet", "eye", "eyes", "skull",
            "skeleton", "muscle", "spine", "ribcage", "shoulder", "silhouette", "figure",
            "proportion", "expression", "skin", "hair",
        ],
        bridges: &["human", "humanoid", "person", "pose", "gesture", "study"],
    },
    ConceptDomain {
        id: "celestial_myth",
        terms: &[
            "angel", "archangel", "seraph", "cherub", "celestial", "divine", "halo",
            "wings", "wing", "feather", "feathers", "goddess", "god", "deity", "spirit",
            "valkyrie", "fairy", "elf", "demon", "devil", "mythical", "ethereal",
        ],
        bridges: &["humanoid", "figure", "woman", "man", "flying", "fantasy"],
    },
    // Locomotion / Action / Poses
    ConceptDomain {
        id: "locomotion",
        terms: &[
            "locomotion", "movement", "motion", "action", "dynamic", "run", "running",
            "sprint", "walk", "walking", "stride", "jog", "jump", "jumping", "leap",
            "fly", "flying", "flight", "float", "floating", "hover", "fall", "falling",
            "swim", "swimming", "climb", "climbing", "dash", "glide", "cycle", "turnaround",
        ],
        bridges: &["pose", "gesture", "figure", "character", "anatomy", "speed"],
    },
    ConceptDomain {
        id: "pose_combat",
        terms: &[
            "pose", "gesture", "stance", "action", "fight", "fighting", "combat", "battle",
            "attack", "block", "dodge", "sword", "duel", "sit", "sitting", "stand",
            "standing", "kneel", "kneeling", "crouch", "recline", "dance", "dancing",
            "ride", "riding", "drive", "driving", "lean",
        ],
        bridges: &["figure", "character", "humanoid", "locomotion", "dynamic"],
    },
    // Scenes / Environments / Biomes / Architecture
    ConceptDomain {
        id: "scene_environment",
        terms: &[
            "scene", "environment", "landscape", "vista", "horizon", "exterior", "backdrop",
            "background", "world", "setting", "stage", "panoramic", "wide", "nature",
            "wilderness", "outdoors", "scenery", "composition",
        ],
        bridges: &["sky", "mountain", "forest", "city", "water", "lighting"],
    },
    ConceptDomain {
        id: "urban_architecture",
        terms: &[
            "city", "cityscape", "urban", "street", "alley", "downtown", "metropolis",
            "skyline", "skyscraper", "building", "architecture", "facade", "bridge",
            "town", "village", "cyberpunk", "noir", "neon", "interior", "room", "hall",
            "studio", "temple", "cathedral", "castle", "fortress", "ruins", "tower",
            "courtyard", "plaza", "balcony", "staircase", "doorway", "window",
        ],
        bridges: &["scene", "environment", "perspective", "lighting", "night"],
    },
    ConceptDomain {
        id: "nature_biome",
        terms: &[
            "forest", "woods", "woodland", "jungle", "grove", "tree", "trees", "foliage",
            "mountain", "mountains", "peak", "cliff", "canyon", "valley", "desert", "dune",
            "ocean", "sea", "beach", "coast", "shore", "water", "river", "stream", "lake",
            "pond", "waterfall", "cave", "cavern", "meadow", "field", "garden", "park",
            "island", "swamp", "tundra", "volcano",
        ],
        bridges: &["scene", "environment", "landscape", "sky", "botanical"],
    },
    ConceptDomain {
        id: "sky_weather",
        terms: &[
            "sky", "cloud", "clouds", "sunset", "sunrise", "dawn", "dusk", "twilight",
            "night", "moon", "sun", "stars", "cosmos", "space", "galaxy", "nebula",
            "planet", "fog", "mist", "haze", "rain", "storm", "lightning", "snow",
            "winter", "autumn", "spring", "summer", "weather", "atmosphere",
        ],
        bridges: &["scene", "lighting", "moody", "horizon", "landscape"],
    },
    // Creatures / Fauna / Animals
    ConceptDomain {
        id: "creature_fauna",
        terms: &[
            "animal", "creature", "beast", "monster", "wildlife", "critter", "pet",
            "cat", "feline", "kitten", "lion", "tiger", "panther", "leopard", "dog",
            "canine", "puppy", "wolf", "fox", "hound", "bear", "horse", "equine",
            "stallion", "unicorn", "deer", "stag", "elk", "buck", "fawn", "dragon",
            "wyvern", "snake", "serpent", "reptile", "lizard", "dinosaur", "fish",
            "koi", "whale", "shark", "dolphin", "insect", "butterfly", "moth", "spider",
        ],
        bridges: &["nature", "fantasy", "wings", "fur", "scale"],
    },
    ConceptDomain {
        id: "avian_winged",
        terms: &[
            "bird", "avian", "eagle", "hawk", "falcon", "owl", "raven", "crow", "swan",
            "phoenix", "wing", "wings", "winged", "feather", "feathers", "plume", "beak",
            "flight", "flying",
        ],
        bridges: &["angel", "creature", "sky", "locomotion"],
    },
    // Lighting / Mood / Atmosphere
    ConceptDomain {
        id: "lighting_mood",
        terms: &[
            "lighting", "light", "shadow", "shadows", "chiaroscuro", "rim", "backlight",
            "spotlight", "sunbeam", "godray", "glow", "bloom", "neon", "warm", "cool",
            "dark", "moody", "noir", "dramatic", "cinematic", "ethereal", "dreamy",
            "pastel", "vibrant", "saturated", "muted", "monochrome", "grayscale", "bw",
            "highcontrast", "ambient", "volumetric", "golden", "silhouette",
        ],
        bridges: &["scene", "atmosphere", "color", "palette"],
    },
    ConceptDomain {
        id: "genre_tone",
        terms: &[
            "fantasy", "scifi", "sci-fi", "futuristic", "cyberpunk", "steampunk",
            "solarpunk", "medieval", "gothic", "horror", "dark", "cozy", "wholesome",
            "serene", "calm", "peaceful", "epic", "heroic", "mystical", "surreal",
            "vintage", "retro", "nostalgic", "minimal", "minimalist", "grunge", "brutalist",
            "editorial", "luxurious", "luxury",
        ],
        bridges: &["mood", "style", "atmosphere", "aesthetic"],
    },
    // Art Styles / Mediums / Design / UI / Materials
    ConceptDomain {
        id: "illustration_medium",
        terms: &[
            "illustration", "drawing", "sketch", "doodle", "lineart", "line", "ink",
            "sumi", "watercolor", "gouache", "oil", "acrylic", "pastel", "charcoal",
            "pencil", "graphite", "marker", "painting", "artwork", "art", "concept",
            "comic", "manga", "anime", "cartoon", "chibi", "vector", "flat", "isometric",
            "pixel", "collage", "print", "etching", "woodcut", "engraving", "calligraphy",
        ],
        bridges: &["style", "design", "texture", "brush"],
    },
    ConceptDomain {
        id: "three_d_photo",
        terms: &[
            "3d", "render", "rendered", "cgi", "octane", "blender", "unreal", "sculpt",
            "clay", "lowpoly", "voxel", "mesh", "wireframe", "shader", "material",
            "photoreal", "photorealistic", "photo", "photograph", "photography", "camera",
            "macro", "bokeh", "dof", "lens", "studio", "shot", "editorial",
        ],
        bridges: &["lighting", "texture", "surface", "mockup"],
    },
    ConceptDomain {
        id: "brand_print_type",
        terms: &[
            "logo", "logotype", "logomark", "mark", "emblem", "crest", "badge", "brand",
            "branding", "identity", "monogram", "icon", "icons", "symbol", "glyph",
            "typography", "type", "typeface", "font", "lettering", "serif", "sans",
            "script", "display", "poster", "flyer", "banner", "thumbnail", "cover",
            "book", "magazine", "album", "packaging", "label", "card", "editorial",
            "layout", "grid", "brochure", "menu", "stationery", "mockup",
        ],
        bridges: &["design", "minimal", "vector", "graphic"],
    },
    ConceptDomain {
        id: "ui_ux_web",
        terms: &[
            "ui", "ux", "interface", "dashboard", "web", "website", "webpage", "landing",
            "app", "mobile", "ios", "android", "desktop", "screen", "wireframe",
            "prototype", "component", "card", "button", "modal", "sidebar", "navbar",
            "header", "hero", "pricing", "saas", "menu", "form", "chart", "graph",
            "table", "widget", "plugin", "designsystem",
        ],
        bridges: &["layout", "mockup", "minimal", "typography"],
    },
    ConceptDomain {
        id: "material_flora",
        terms: &[
            "texture", "pattern", "surface", "material", "fabric", "cloth", "silk",
            "leather", "metal", "chrome", "gold", "silver", "copper", "rust", "wood",
            "timber", "stone", "marble", "rock", "concrete", "brick", "glass", "crystal",
            "paper", "parchment", "ceramic", "clay", "plastic", "rubber", "smoke", "fire",
            "flame", "spark", "flower", "floral", "blossom", "rose", "leaf", "leaves",
            "plant", "botanical", "vine", "moss", "mushroom", "branch",
        ],
        bridges: &["background", "detail", "seamless", "tile"],
    },
    // Objects / Props / Vehicles / Weapons / Clothing / Food
    ConceptDomain {
        id: "vehicles_mech",
        terms: &[
            "vehicle", "car", "auto", "automobile", "sedan", "sports", "truck", "van",
            "motorcycle", "motorbike", "bike", "bicycle", "ship", "boat", "yacht",
            "vessel", "submarine", "spaceship", "starship", "shuttle", "aircraft", "plane",
            "jet", "helicopter", "train", "locomotive", "mech", "mecha", "robot", "drone",
            "tank", "rover", "cockpit", "wheel",
        ],
        bridges: &["scifi", "industrial", "metal", "action"],
    },
    ConceptDomain {
        id: "weapons_props",
        terms: &[
            "weapon", "sword", "blade", "katana", "dagger", "axe", "hammer", "spear",
            "lance", "staff", "wand", "bow", "arrow", "gun", "rifle", "pistol", "shield",
            "armor", "helmet", "gauntlet", "prop", "item", "artifact", "relic", "chest",
            "potion", "bottle", "jar", "key", "book", "scroll", "lantern", "candle",
            "chair", "table", "desk", "lamp", "furniture", "mask", "crown", "jewelry",
            "ring", "necklace", "amulet", "instrument", "guitar", "piano", "clock",
        ],
        bridges: &["fantasy", "design", "icon", "render"],
    },
    ConceptDomain {
        id: "clothing_food",
        terms: &[
            "clothing", "clothes", "outfit", "costume", "garment", "dress", "gown",
            "suit", "jacket", "coat", "hoodie", "shirt", "pants", "robe", "cloak",
            "cape", "hat", "hood", "shoe", "boot", "sneaker", "fashion", "apparel",
            "food", "meal", "dish", "drink", "beverage", "coffee", "tea", "cocktail",
            "fruit", "berry", "cake", "dessert", "bread", "ramen", "sushi", "pizza",
        ],
        bridges: &["style", "character", "product", "photo"],
    },
];

/// Output of zero-AI conceptual query expansion.
#[derive(Debug, Clone, Default)]
pub struct ConceptExpansion {
    pub matched_domains: Vec<&'static str>,
    pub terms: Vec<String>,
}

fn normalize_token(raw: &str) -> String {
    let lc = raw.trim().to_ascii_lowercase();
    match lc.as_str() {
        "women" => "woman".to_string(),
        "men" => "man".to_string(),
        "people" => "person".to_string(),
        "feet" => "foot".to_string(),
        "teeth" => "tooth".to_string(),
        "leaves" => "leaf".to_string(),
        "wolves" => "wolf".to_string(),
        "knives" => "knife".to_string(),
        "mice" => "mouse".to_string(),
        "children" => "child".to_string(),
        _ => lc,
    }
}

fn candidate_stems(tok: &str) -> Vec<String> {
    let norm = normalize_token(tok);
    let mut out = vec![norm.clone()];
    if norm.len() > 4 && norm.ends_with("ies") {
        out.push(format!("{}y", &norm[..norm.len() - 3]));
    } else if norm.len() > 4 && norm.ends_with("es") {
        out.push(norm[..norm.len() - 2].to_string());
    } else if norm.len() > 3 && norm.ends_with('s') && !norm.ends_with("ss") {
        out.push(norm[..norm.len() - 1].to_string());
    }
    if norm.len() > 5 && norm.ends_with("ing") {
        let base = &norm[..norm.len() - 3];
        out.push(base.to_string());
        out.push(format!("{base}e"));
    }
    if norm.len() > 4 && norm.ends_with("ed") {
        let base = &norm[..norm.len() - 2];
        out.push(base.to_string());
        out.push(format!("{base}e"));
    }
    out
}

/// Expands a user search phrase into related creative concept terms across
/// anatomy/humanoids, locomotion, scenes, creatures, lighting, mediums, UI, and props.
/// Returns at most `max_terms` unique terms excluding tokens already present verbatim.
pub fn expand_conceptual_terms(query: &str, max_terms: usize) -> ConceptExpansion {
    let cap = max_terms.clamp(1, 32);
    let raw_tokens: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric() && c != '-')
        .map(|t| t.trim().to_ascii_lowercase())
        .filter(|t| t.chars().count() >= 2)
        .collect();
    if raw_tokens.is_empty() {
        return ConceptExpansion::default();
    }

    let original_set: HashSet<String> = raw_tokens.iter().cloned().collect();
    let mut domain_scores: HashMap<usize, usize> = HashMap::new();

    for tok in &raw_tokens {
        let stems = candidate_stems(tok);
        for (idx, dom) in CONCEPT_DOMAINS.iter().enumerate() {
            let hit = stems.iter().any(|s| {
                dom.terms.contains(&s.as_str()) || dom.bridges.contains(&s.as_str())
            });
            if hit {
                *domain_scores.entry(idx).or_insert(0) += if stems
                    .iter()
                    .any(|s| dom.terms.contains(&s.as_str()))
                {
                    2
                } else {
                    1
                };
            }
        }
    }

    if domain_scores.is_empty() {
        return ConceptExpansion::default();
    }

    let mut ranked: Vec<(usize, usize)> = domain_scores.into_iter().collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let top_indices: Vec<usize> = ranked.iter().take(3).map(|&(idx, _)| idx).collect();
    let matched_domains: Vec<&'static str> = top_indices
        .iter()
        .map(|&idx| CONCEPT_DOMAINS[idx].id)
        .collect();
    let mut terms: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = original_set;

    // Pass 1: round-robin across top matching domains so multi-domain terms like "angel"
    // pull balanced coverage from BOTH humanoid and celestial_myth within the cap.
    let max_len = top_indices
        .iter()
        .map(|&idx| CONCEPT_DOMAINS[idx].terms.len())
        .max()
        .unwrap_or(0);
    'pass1: for pos in 0..max_len {
        for &idx in &top_indices {
            if let Some(&term) = CONCEPT_DOMAINS[idx].terms.get(pos) {
                if seen.insert(term.to_string()) {
                    terms.push(term.to_string());
                    if terms.len() >= cap {
                        break 'pass1;
                    }
                }
            }
        }
    }

    // Pass 2: secondary bridge terms if room remains.
    if terms.len() < cap {
        'pass2: for &idx in &top_indices {
            for &term in CONCEPT_DOMAINS[idx].bridges {
                if seen.insert(term.to_string()) {
                    terms.push(term.to_string());
                    if terms.len() >= cap {
                        break 'pass2;
                    }
                }
            }
        }
    }

    ConceptExpansion {
        matched_domains,
        terms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expands_angel_to_humanoid_and_celestial_concepts() {
        let exp = expand_conceptual_terms("angel", 20);
        assert!(exp.matched_domains.contains(&"humanoid"));
        assert!(exp.matched_domains.contains(&"celestial_myth"));
        assert!(exp.terms.iter().any(|t| t == "wings" || t == "seraph"));
        assert!(exp.terms.iter().any(|t| t == "figure" || t == "human"));
        assert!(!exp.terms.iter().any(|t| t == "angel"));
    }

    #[test]
    fn normalizes_irregular_plurals_and_ing() {
        let w = expand_conceptual_terms("women", 16);
        assert!(w.matched_domains.contains(&"humanoid"));
        assert!(w.terms.iter().any(|t| t == "female" || t == "figure"));

        let r = expand_conceptual_terms("running", 16);
        assert!(r.matched_domains.contains(&"locomotion"));
        assert!(r.terms.iter().any(|t| t == "sprint" || t == "walk"));
    }

    #[test]
    fn returns_empty_for_unknown_gibberish() {
        let exp = expand_conceptual_terms("zzxqvw99", 16);
        assert!(exp.matched_domains.is_empty());
        assert!(exp.terms.is_empty());
    }
}
