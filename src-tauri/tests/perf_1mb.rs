use rmd_lib::markdown::{
    render_markdown_chunk, render_markdown_to_html, render_markdown_to_html_with_base,
    MAX_CHUNK_BYTES,
};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, Instant};

fn synthetic_markdown(target_bytes: usize) -> String {
    let mut out = String::with_capacity(target_bytes + 1024);
    out.push_str("# Perf Fixture\n\n");
    out.push_str("> [!NOTE]\n> Benchmark document for RMD v0.1.\n\n");
    out.push_str("```rust\nfn main() {\n    println!(\"hello\");\n}\n```\n\n");
    let chunk = "## Section\n\n- [x] done item\n- [ ] todo item\n\nParagraph text with `code` and a [link](#perf-fixture).\n\n| Col | Val |\n| --- | --- |\n| a | 1 |\n\n";
    while out.len() < target_bytes {
        out.push_str(chunk);
    }
    out.truncate(target_bytes);
    out
}

#[test]
fn open_and_render_1mb_under_one_second() {
    let markdown = synthetic_markdown(1024 * 1024);
    assert!(markdown.len() >= 1024 * 1024);

    let dir = std::env::temp_dir().join(format!(
        "rmd-perf-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&dir).expect("temp dir");
    let path: PathBuf = dir.join("big.md");
    {
        let mut file = fs::File::create(&path).expect("create");
        file.write_all(markdown.as_bytes()).expect("write");
    }

    let started = Instant::now();
    let source = fs::read_to_string(&path).expect("read_file equivalent");
    let rendered = render_markdown_to_html_with_base(&source, Some(&dir));
    let elapsed = started.elapsed();

    assert!(
        !rendered.html.is_empty(),
        "renderer returned empty HTML for 1 MB input"
    );
    assert!(
        rendered.headings.len() > 10,
        "expected many headings in synthetic fixture"
    );
    // The 1s guarantee is for release builds; debug CI runners are much slower.
    let limit = if cfg!(debug_assertions) {
        Duration::from_secs(30)
    } else {
        Duration::from_millis(1000)
    };
    assert!(elapsed < limit, "open+render took {:?}, limit is {:?}", elapsed, limit);

    // Keep a debug-friendly call path warm for non-release CI too.
    let _ = render_markdown_to_html("# tiny\n");

    let _ = fs::remove_dir_all(dir);
}

/// The chunk path must stay fast and bounded even when a "1 MB+" file is one
/// enormous line: line counting alone cannot save the renderer in that case.
#[test]
fn chunk_path_bounds_a_single_2mb_line() {
    let dir = std::env::temp_dir().join(format!(
        "rmd-perf-chunk-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&dir).expect("temp dir");
    let path = dir.join("single-line.md");
    let source = "z".repeat(2 * 1024 * 1024);
    assert!(source.len() > 1024 * 1024);
    fs::write(&path, &source).expect("write 2 MB single-line fixture");

    let started = Instant::now();
    let from_disk = fs::read_to_string(&path).expect("read fixture");
    let rendered = render_markdown_chunk(&from_disk, Some(&dir), 2000);
    let elapsed = started.elapsed();

    assert!(rendered.truncated, "chunk renderer must report truncation");
    assert!(rendered.html.contains('z'), "expected the bounded line prefix");
    assert!(
        rendered.html.len() <= MAX_CHUNK_BYTES * 2,
        "HTML was not bounded: {} bytes",
        rendered.html.len()
    );
    let limit = if cfg!(debug_assertions) {
        Duration::from_secs(30)
    } else {
        Duration::from_millis(1000)
    };
    assert!(elapsed < limit, "chunk render took {:?}, limit is {:?}", elapsed, limit);

    let _ = fs::remove_dir_all(dir);
}
