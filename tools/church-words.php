<?php
// Used by build.sh: turns the tables in church-words.md into a PHP file for the server.
// php tools/church-words.php church-words.md dist/api/terms.php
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
echo count($words) . " church words added\n";
