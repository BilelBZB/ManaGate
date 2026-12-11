//! Local, bounded French/English expansion of cross-session search terms (Rust-only,
//! 11 December 2026). No model, no service, no dependency: a fixed table of technical
//! vocabulary, read in both directions.
//!
//! Rules:
//! - multi-word technical expressions are matched first, as a whole (`clé privée`,
//!   `point d'entrée`, `code de sortie`); their words are then not translated one by one, so
//!   `entrée` alone (input) is never read as `entry point`, nor `sortie` in `code de sortie` as
//!   `output`;
//! - only listed words are translated; a word with two technical senses lists both translations
//!   (`requête`: query, request) but distinct words are never merged;
//! - negations and constraints have their own entries (`sans`/`without`, `pas`/`not`,
//!   `jamais`/`never`, `sauf`/`except`), so they keep their meaning across languages;
//! - lookups fold case, diacritics and a plural or feminine ending; the table holds base forms.
//!
//! The caller keeps the words as typed and weighs translated matches below exact ones.

/// French and English equivalents. One row per pair; a term with several translations has
/// several rows. Either side may be an expression of several words. The first 12 rows reuse the
/// hybrid glossary of `search.rs`.
pub const PAIRS: &[(&str, &str)] = &[
    ("erreur", "error"),
    ("échec", "failure"),
    ("colonne", "column"),
    ("requête", "query"),
    ("commande", "command"),
    ("fichier", "file"),
    ("chemin", "path"),
    ("révision", "revision"),
    ("délai", "timeout"),
    ("rappel", "recall"),
    ("verrou", "lock"),
    ("mémoire", "memory"),
    // Expressions.
    ("clé privée", "private key"),
    ("clé publique", "public key"),
    ("point d'entrée", "entry point"),
    ("point d'entrée", "entrypoint"),
    ("code de sortie", "exit code"),
    ("temps d'exécution", "run time"),
    ("temps d'exécution", "runtime"),
    ("environnement d'exécution", "runtime"),
    ("ligne de commande", "command line"),
    ("mot de passe", "password"),
    ("base de données", "database"),
    ("mise à jour", "update"),
    ("retour arrière", "rollback"),
    ("jeton d'accès", "access token"),
    ("pas à pas", "step by step"),
    ("sortie standard", "stdout"),
    ("sortie d'erreur", "stderr"),
    ("machine à états", "state machine"),
    // Constraints and negations.
    ("sans", "without"),
    ("avant", "before"),
    ("après", "after"),
    ("pas", "not"),
    ("aucun", "none"),
    ("jamais", "never"),
    ("sauf", "except"),
    ("seulement", "only"),
    ("uniquement", "only"),
    // Words.
    ("requête", "request"),
    ("sortie", "output"),
    ("entrée", "input"),
    ("fragment", "chunk"),
    ("couper", "split"),
    ("coupé", "split"),
    ("scinder", "split"),
    ("preuve", "evidence"),
    ("sauvegarde", "backup"),
    ("enregistrer", "save"),
    ("enregistré", "saved"),
    ("écraser", "overwrite"),
    ("écrasé", "overwritten"),
    ("écrasement", "overwriting"),
    ("modification", "edit"),
    ("modifié", "edited"),
    ("modifier", "modify"),
    ("utilisateur", "user"),
    ("profil", "profile"),
    ("géré", "managed"),
    ("guide", "guidance"),
    ("conflit", "conflict"),
    ("désactiver", "deactivate"),
    ("activer", "activate"),
    ("paquet", "package"),
    ("exécution", "execution"),
    ("exécuter", "execute"),
    ("lancer", "launch"),
    ("journal", "log"),
    ("avertissement", "warning"),
    ("sécurité", "security"),
    ("clé", "key"),
    ("jeton", "token"),
    ("droit", "permission"),
    ("autorisation", "authorization"),
    ("télémétrie", "telemetry"),
    ("fournisseur", "provider"),
    ("vérificateur", "verifier"),
    ("vérifier", "verify"),
    ("étalonnage", "calibration"),
    ("campagne", "campaign"),
    ("résultat", "result"),
    ("mesure", "measurement"),
    ("mesuré", "measured"),
    ("coût", "cost"),
    ("arrêt", "stop"),
    ("arrêter", "stop"),
    ("suppression", "deletion"),
    ("supprimer", "delete"),
    ("conserver", "keep"),
    ("conservé", "kept"),
    ("historique", "history"),
    ("ancien", "previous"),
    ("ancien", "legacy"),
    ("copie", "copy"),
    ("copié", "copied"),
    ("démarrer", "start"),
    ("redémarrer", "restart"),
    ("serveur", "server"),
    ("réseau", "network"),
    ("flux", "stream"),
    ("expurger", "redact"),
    ("expurgé", "redacted"),
    ("fuite", "leak"),
    ("empreinte", "digest"),
    ("intégrité", "integrity"),
    ("dépôt", "repository"),
    ("branche", "branch"),
    ("fusion", "merge"),
    ("échouer", "fail"),
    ("échoue", "fails"),
    ("manquant", "missing"),
    ("manque", "missing"),
    ("règle", "rule"),
    ("compilation", "build"),
    ("dépendance", "dependency"),
    ("version", "version"),
];

/// At most this many translations per term, so an expansion stays bounded.
pub const MAX_TRANSLATIONS: usize = 4;

/// Fold one word: lower case, no diacritics, apostrophes dropped, then one plural ending (`s`,
/// `x`) removed from words longer than three letters and final `e`s while the word is longer
/// than four (`coupées` and `coupé` both give `coup`). Both the table and the query are folded the same way.
pub fn fold(word: &str) -> String {
    let mut out: String = word
        .to_lowercase()
        .chars()
        .filter(|c| *c != '\'' && *c != '’')
        .map(|c| match c {
            'à' | 'â' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' => 'i',
            'ô' | 'ö' => 'o',
            'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ÿ' => 'y',
            other => other,
        })
        .collect();
    for ending in ['s', 'x'] {
        if out.chars().count() > 3 && out.ends_with(ending) {
            out.pop();
            break;
        }
    }
    while out.chars().count() > 4 && out.ends_with('e') {
        out.pop();
    }
    out
}

/// Words of a table entry or a query, split as the query tokenizer does (`d'entrée` → `d`,
/// `entrée`), folded.
pub fn folded_words(text: &str) -> Vec<String> {
    text.split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty())
        .map(fold)
        .collect()
}

/// One table entry seen from one language: its folded words and the other side.
struct Side {
    from: Vec<String>,
    to: &'static str,
}

fn sides() -> &'static Vec<Side> {
    static CELL: std::sync::OnceLock<Vec<Side>> = std::sync::OnceLock::new();
    CELL.get_or_init(|| {
        let mut all = Vec::new();
        for (fr, en) in PAIRS {
            all.push(Side {
                from: folded_words(fr),
                to: en,
            });
            all.push(Side {
                from: folded_words(en),
                to: fr,
            });
        }
        all
    })
}

/// The longest table expression (two words or more) starting at `words[at]` (folded query
/// words), with its translations: `(length, translations)`.
pub fn expression_at(words: &[String], at: usize) -> Option<(usize, Vec<&'static str>)> {
    let mut best: Option<(usize, Vec<&'static str>)> = None;
    for side in sides().iter().filter(|s| s.from.len() >= 2) {
        let n = side.from.len();
        if at + n <= words.len() && words[at..at + n] == side.from[..] {
            match &mut best {
                Some((len, list)) if *len == n => {
                    if !list.contains(&side.to) {
                        list.push(side.to);
                    }
                }
                Some((len, _)) if *len > n => {}
                _ => best = Some((n, vec![side.to])),
            }
        }
    }
    best.map(|(n, mut list)| {
        list.truncate(MAX_TRANSLATIONS);
        (n, list)
    })
}

/// Translations of a single word (folded lookup), at most `MAX_TRANSLATIONS`.
pub fn word_translations(word: &str) -> Vec<&'static str> {
    let key = fold(word);
    let mut out: Vec<&'static str> = Vec::new();
    for side in sides()
        .iter()
        .filter(|s| s.from.len() == 1 && s.from[0] == key)
    {
        if !out.contains(&side.to) && fold(side.to) != key {
            out.push(side.to);
        }
    }
    out.truncate(MAX_TRANSLATIONS);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(q: &str) -> Vec<String> {
        folded_words(q)
    }

    #[test]
    fn folding_and_inflections() {
        assert_eq!(fold("Clés"), "cle");
        assert_eq!(fold("privées"), "priv");
        assert_eq!(fold("privée"), "priv");
        assert_eq!(fold("Entrée"), "entr");
        assert_eq!(fold("files"), "file");
        assert_eq!(fold("bus"), "bus", "short words keep their ending");
        assert_eq!(word_translations("fichiers"), ["file"]);
        assert_eq!(word_translations("Files"), ["fichier"]);
        assert_eq!(word_translations("coupées"), ["split"]);
    }

    #[test]
    fn expressions_are_whole_and_first() {
        let w = words("protection des clés privées coupées");
        assert_eq!(expression_at(&w, 2), Some((2, vec!["private key"])));
        let w = words("l'ancien point d'entrée de la CLI");
        assert_eq!(
            expression_at(&w, 2),
            Some((3, vec!["entry point", "entrypoint"]))
        );
        let w = words("Use the private key and the exit code");
        assert_eq!(expression_at(&w, 2), Some((2, vec!["clé privée"])));
        assert_eq!(expression_at(&w, 6), Some((2, vec!["code de sortie"])));
    }

    #[test]
    fn counter_examples_keep_senses_apart() {
        // `entrée` alone is input, never an entry point; `sortie` alone is output, never an exit code.
        assert_eq!(word_translations("entrée"), ["input"]);
        assert_eq!(word_translations("sortie"), ["output"]);
        assert_eq!(expression_at(&words("entrée du formulaire"), 0), None);
        // `point` alone and `clé` alone are not expressions.
        assert_eq!(expression_at(&words("point de vue"), 0), None);
        assert_eq!(word_translations("point"), Vec::<&str>::new());
        assert_eq!(word_translations("clé"), ["key"]);
        // "pas à pas" is a step-by-step expression, not a negation.
        assert_eq!(
            expression_at(&words("procédure pas à pas"), 1),
            Some((3, vec!["step by step"]))
        );
        // A word with two technical senses lists both, distinct words are not merged.
        assert_eq!(word_translations("requête"), ["query", "request"]);
        assert_eq!(
            word_translations("couple"),
            Vec::<&str>::new(),
            "no prefix guess: couple is not couper"
        );
        // Unknown words and identifiers have no translation.
        assert!(word_translations("kestrelctl").is_empty());
        assert!(word_translations("io_uring").is_empty());
    }

    #[test]
    fn negations_and_constraints_cross_languages() {
        assert_eq!(word_translations("sans"), ["without"]);
        assert_eq!(word_translations("without"), ["sans"]);
        assert_eq!(word_translations("pas"), ["not"]);
        assert_eq!(word_translations("never"), ["jamais"]);
        assert_eq!(word_translations("only"), ["seulement", "uniquement"]);
    }

    #[test]
    fn bounded_table() {
        for (fr, en) in PAIRS {
            assert!(!fr.trim().is_empty() && !en.trim().is_empty());
            assert!(folded_words(fr).len() <= 4 && folded_words(en).len() <= 4);
        }
        assert!(PAIRS.len() <= 160);
    }
}
