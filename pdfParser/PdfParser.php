<?php
require __DIR__ . '/vendor/autoload.php';

use Smalot\PdfParser\Parser;
$pdfPath = isset($argv[1]) ? $argv[1] : __DIR__ . '/53785354.pdf';

if (!file_exists($pdfPath)) {
    $pdfPath = __DIR__ . '/' . $pdfPath;
}

if (!file_exists($pdfPath)) {
    echo "Error: PDF file not found: $pdfPath\n";
    exit(1);
}

$parser = new Parser();
$pdf = $parser->parseFile($pdfPath);

$text = $pdf->getText();

echo $text;
