#!/bin/sh

set -eu
export LC_ALL=C

file="$1"
size=$(wc -c < "$file")
offset=0

while [ "$offset" -lt "$size" ]; do
    record=$(
        dd if="$file" bs=1 skip="$offset" count=144 2>/dev/null |
        od -bv |
        awk -v offset="$offset" -v size="$size" '
        function fail() {
            print "Invalid DAT header at " offset > "/dev/stderr"
            exit 1
        }

        function oct(s,    j,n) {
            n = 0
            for (j = 1; j <= length(s); j++)
                n = n * 8 + substr(s,j,1)
            return n
        }

        function byte() {
            if (p > n) fail()
            return a[p++]
        }

        function varint(    b,v,m) {
            v = 0
            m = 1
            do {
                b = byte()
                v += (b % 128) * m
                m *= 128
                if (b >= 128 && m > 268435456) fail()
            } while (b >= 128)
            return v
        }

        {
            for (i = 2; i <= NF; i++)
                a[++n] = oct($i)
        }

        END {
            p = 1
            if (byte() != 10) fail()

            len = varint()
            nextoff = offset + p - 1 + len

            if (len < 1 || nextoff > size) fail()
            if (byte() != 10) fail()

            clen = varint()
            if (clen < 1 || clen > 128 ||
                offset+p-1+clen > nextoff) fail()

            code = ""
            for (i = 0; i < clen; i++)
                code = code sprintf("%c", byte())

            if (code !~ /^[!-~]+$/) fail()

            printf "%d %s\n", nextoff, tolower(code)
        }'
    )

    nextoffset="${record%% *}"
    code="${record#* }"

    [ "$nextoffset" -gt "$offset" ]
    printf '%s\n' "$code"

    offset="$nextoffset"
done
