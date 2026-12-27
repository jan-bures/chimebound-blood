#!/usr/bin/env bash
# Create a self-signed code-signing certificate for test-signing MSIX packages.
#
#   ./make-test-cert.sh "CN=Chimebound Dev" [out-basename] [pfx-password]
#
# The subject MUST equal the <Identity Publisher="..."> in AppxManifest.xml
# (exact DN string, e.g. "CN=Chimebound Dev" or "CN=Contoso, O=Contoso, C=US").
# A bare name without "=" is treated as "CN=<name>".
#
# Outputs (default basename build/certs/test-signing):
#   <base>.key  private key (PEM)     <base>.crt  certificate (PEM)
#   <base>.pfx  PKCS#12 key+cert      <base>.cer  certificate (DER) - import into
#               (password: arg 3, default "test")   "Trusted People" (LocalMachine)
#                                                     on the test PC to install the MSIX.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

SUBJECT="${1:?usage: make-test-cert.sh \"CN=Publisher\" [out-basename] [pfx-password]}"
BASE="${2:-$HERE/build/certs/test-signing}"
PASS="${3:-test}"
[[ "$SUBJECT" == *=* ]] || SUBJECT="CN=$SUBJECT"

mkdir -p "$(dirname "$BASE")"

# Convert "CN=A, O=B, C=US" (Windows display order = reverse of DER order) into
# openssl's "/C=US/O=B/CN=A" so Windows renders the subject exactly as given.
OSSL_SUBJ="$(python3 - "$SUBJECT" <<'PY'
import sys
parts, cur, q = [], "", False
for ch in sys.argv[1]:
    if ch == '"':
        q = not q
    elif ch == ',' and not q:
        parts.append(cur.strip()); cur = ""
    else:
        cur += ch
if cur.strip():
    parts.append(cur.strip())
print("".join("/" + p.replace("/", "\\/") for p in reversed(parts)))
PY
)"

CONF="$(mktemp)"
trap 'rm -f "$CONF"' EXIT
cat > "$CONF" <<'EOF'
[req]
distinguished_name = dn
prompt = no
[dn]
[ext]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = codeSigning
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
EOF

openssl req -x509 -new -newkey rsa:3072 -nodes -sha256 -days 825 \
  -subj "$OSSL_SUBJ" -config "$CONF" -extensions ext \
  -keyout "$BASE.key" -out "$BASE.crt" 2>/dev/null
openssl x509 -in "$BASE.crt" -outform DER -out "$BASE.cer"
# -legacy-compatible algorithms (AES-256/SHA256 are fine for Windows 10 1709+ and osslsigncode)
openssl pkcs12 -export -inkey "$BASE.key" -in "$BASE.crt" -name "$SUBJECT" \
  -passout "pass:$PASS" -out "$BASE.pfx"
chmod 600 "$BASE.key" "$BASE.pfx"

echo "Subject : $(openssl x509 -in "$BASE.crt" -noout -subject -nameopt RFC2253 | sed 's/^subject=//')"
echo "SHA1    : $(openssl x509 -in "$BASE.crt" -noout -fingerprint -sha1 | cut -d= -f2)"
echo "Files   : $BASE.{key,crt,cer,pfx}  (pfx password: $PASS)"
