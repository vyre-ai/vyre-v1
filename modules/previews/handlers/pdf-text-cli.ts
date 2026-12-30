// The words of one big PDF, taken by a program of its own (handlers/pdf-big.ts runs it), so that a huge or strange file can not stop the server answering everybody else.
// node pdf-text-cli.ts <the pdf> <where to write the words and the page count>
import fs from "node:fs";
import { pdfTextPure } from "./render.ts";

const [input, output] = process.argv.slice(2);
if (input !== undefined && output !== undefined) fs.writeFileSync(output, JSON.stringify(pdfTextPure(new Uint8Array(fs.readFileSync(input)))));
