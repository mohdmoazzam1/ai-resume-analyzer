"use strict";

const zlib = require("node:zlib");
const http = require("node:http");

function pdfEscape(text) {
    return String(text).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/\r?\n/g, " ");
}

function pdfContent(lines) {
    return lines.map((line, index) =>
        index === 0
            ? `BT /F1 12 Tf 72 720 Td (${pdfEscape(line)}) Tj`
            : `0 -14 Td (${pdfEscape(line)}) Tj`
    ).join("\n") + "\nET";
}

function ascii85Encode(buf) {
    const out = [];
    for (let i = 0; i < buf.length; i += 4) {
        const chunk = buf.subarray(i, i + 4);
        if (chunk.length === 4 && chunk[0] === 0 && chunk[1] === 0 && chunk[2] === 0 && chunk[3] === 0) {
            out.push("z");
            continue;
        }
        let value = 0;
        for (let k = 0; k < 4; k += 1) value = (value * 256 + (chunk[k] || 0)) >>> 0;
        const chars = [];
        for (let k = 4; k >= 0; k -= 1) {
            chars[k] = String.fromCharCode((value % 85) + 33);
            value = Math.floor(value / 85);
        }
        out.push(chars.join(""));
    }
    return Buffer.from(out.join("") + "~>", "latin1");
}

function buildPdf(streamText, options) {
    const opts = options || {};
    let data;
    let filter = "";
    if (opts.ascii85) {
        data = ascii85Encode(zlib.deflateSync(Buffer.from(streamText, "latin1")));
        filter = "/Filter [ /ASCII85Decode /FlateDecode ] ";
    } else if (opts.flate) {
        data = zlib.deflateSync(Buffer.from(streamText, "latin1"));
        filter = "/Filter /FlateDecode ";
    } else {
        data = Buffer.from(streamText, "latin1");
    }
    const parts = [];
    parts.push(Buffer.from("%PDF-1.4\n", "latin1"));
    parts.push(Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"));
    parts.push(Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", "latin1"));
    if (opts.image) {
        parts.push(Buffer.from("5 0 obj\n<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n\x00\nendstream\nendobj\n", "latin1"));
    }
    parts.push(Buffer.from("3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n", "latin1"));
    parts.push(Buffer.from(`4 0 obj\n<< ${filter}/Length ${data.length} >>\nstream\n`, "latin1"));
    parts.push(data);
    parts.push(Buffer.from("\nendstream\nendobj\n", "latin1"));
    if (opts.encrypt) parts.push(Buffer.from("trailer\n<< /Encrypt 9 0 R >>\n%%EOF\n", "latin1"));
    else parts.push(Buffer.from("%%EOF\n", "latin1"));
    return Buffer.concat(parts);
}

function makePdf(lines, options) {
    return buildPdf(pdfContent(lines), options);
}

function makeCompressedPdf(lines) {
    return makePdf(lines, { flate: true });
}

function makeAscii85Pdf(lines) {
    return makePdf(lines, { ascii85: true });
}

function makeScannedPdf() {
    return buildPdf("q 100 0 0 100 0 0 cm /Im1 Do Q\n", { image: true });
}

function makeEncryptedPdf(lines) {
    return makePdf(lines || ["Secret resume text for a protected file"], { encrypt: true });
}

function crc32(buf) {
    return typeof zlib.crc32 === "function" ? zlib.crc32(buf) >>> 0 : 0;
}

function makeZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name, "utf8");
        const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), "utf8");
        const crc = crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        const localBlock = Buffer.concat([local, name, data]);
        locals.push(localBlock);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        centrals.push(Buffer.concat([central, name]));
        offset += localBlock.length;
    }
    const cd = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    return Buffer.concat([...locals, cd, eocd]);
}

function xmlEscape(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function makeDocx(lines) {
    const paragraphs = lines.map((line) => `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(line)}</w:t></w:r></w:p>`).join("");
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`;
    return makeZip([
        { name: "[Content_Types].xml", data: contentTypes },
        { name: "word/document.xml", data: documentXml }
    ]);
}

function makeEmptyDocx() {
    const documentXml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body></w:body></w:document>`;
    return makeZip([{ name: "word/document.xml", data: documentXml }]);
}

function makeCorruptDocx() {
    return Buffer.from("this is not a docx file", "utf8");
}

function makeEncryptedDocx() {
    return Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);
}

function startMockOllama(handler) {
    const server = http.createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", () => handler(req, res, body));
    });
    return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            resolve({
                url: `http://127.0.0.1:${port}`,
                close: () => new Promise((done) => server.close(done))
            });
        });
    });
}

function sendJson(res, status, value) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
}

module.exports = {
    startMockOllama,
    sendJson,
    pdfEscape,
    pdfContent,
    buildPdf,
    makePdf,
    makeCompressedPdf,
    makeAscii85Pdf,
    makeScannedPdf,
    makeEncryptedPdf,
    makeZip,
    makeDocx,
    makeEmptyDocx,
    makeCorruptDocx,
    makeEncryptedDocx
};
