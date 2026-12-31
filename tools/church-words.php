<?php
// Used by build.sh: turns the tables in church-words.md into a PHP file for the server.
// php tools/church-words.php church-words.md dist/api/terms.php
const WORDS_MAX = 7000; // same as in src/translate/listen.js: characters sent to Soniox per spoken language
[, $from, $to] = $argv;
$words = [];
$seen = [];
foreach (file($from, FILE_IGNORE_NEW_LINES) as $i => $line) {
    if (strpos(ltrim($line), '|') !== 0) continue;                          // not a table row
    $c = array_map('trim', explode('|', trim(trim($line), '|')));
    if ($c[0] === 'Thai' || preg_match('/^:?-+:?$/', $c[0])) continue;       // the table's head
    [$th, $en, $only] = [$c[0], $c[1] ?? '', $c[2] ?? ''];
    if (!mb_check_encoding($line, 'UTF-8')) { fwrite(STDERR, "$from line " . ($i + 1) . ": not saved as UTF-8 text\n"); exit(1); }
    $wrong = $th === '' || $en === '' ? 'a word is missing' : (in_array($only, ['', 'th', 'en'], true) ? '' : 'the third column must be empty, th or en');
    foreach ($only ? [$only] : ['th', 'en'] as $spoken) {                   // each spoken word may have one translation
        $word = $spoken . ' ' . mb_strtolower($spoken === 'th' ? $th : $en);
        if (isset($seen[$word])) $wrong = $wrong ?: 'this word is already on line ' . $seen[$word];
        $seen[$word] = $i + 1;
    }
    if ($wrong) { fwrite(STDERR, "$from line " . ($i + 1) . ": $wrong\n"); exit(1); }
    $words[] = $only ? [$th, $en, $only] : [$th, $en];
}
if (!$words) { fwrite(STDERR, "$from has no words\n"); exit(1); }
file_put_contents($to, "<?php\n// Made by build.sh from church-words.md. Don't edit here.\nreturn " . var_export($words, true) . ";\n");
// Count like churchContext() in listen.js does, and say so when the phone would leave words out.
foreach (['th' => 'Thai', 'en' => 'English'] as $spoken => $name) {
    $size = 0;
    foreach ($words as $w) {
        if (isset($w[2]) && $w[2] !== $spoken) continue;
        [$source, $target] = $spoken === 'th' ? [$w[0], $w[1]] : [$w[1], $w[0]];
        $size += mb_strlen(json_encode(['source' => $source, 'target' => $target], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)) + mb_strlen($source) + 3;
        if ($size > WORDS_MAX) { echo "WARNING: list too long. When $name is spoken, everything from \"$w[0]\" on is left out\n"; break; }
    }
}
echo count($words) . " church words added\n";
