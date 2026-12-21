function fail() {
    print "unknown"
    exit 1
}

function oct(s,    j,v) {
    v = 0
    for (j = 1; j <= length(s); j++)
        v = v * 8 + substr(s,j,1)
    return v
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
    entryEnd = p + len

    if (byte() != 10) fail()
    len = varint()

    if (len < 1 || len > 128) fail()

    p += len

    if (p >= entryEnd || byte() != 18) fail()

    len = varint()
    recordEnd = p + len

    if (recordEnd > entryEnd || len < 1) fail()

    tag = byte()

    if (tag == 10) {
        len = varint()

        if (len != 4 && len != 16) fail()
        if (p + len > recordEnd) fail()

        bits = len * 8
        p += len

        if (p < recordEnd) {
            if (byte() != 16) fail()
            prefix = varint()
            if (prefix > bits) fail()
        }

        if (p != recordEnd) fail()

        print "ip"

    } else {
        if (tag == 8) {
            type = varint()
            if (type > 3) fail()
            tag = byte()
        }

        if (tag != 18) fail()

        len = varint()

        if (len < 1 || p + len > recordEnd) fail()

        print "domain"
    }
}
