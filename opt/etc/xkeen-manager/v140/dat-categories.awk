BEGIN {
    state = "tag"
    pos = 0
}

function fail() {
    failed = 1
    print "Unsupported DAT structure" > "/dev/stderr"
    exit 1
}

function oct(s,    j,n) {
    n = 0
    for (j = 1; j <= length(s); j++)
        n = n * 8 + substr(s,j,1)
    return n
}

{
    i = 2
    if (state == "skip" && end-pos >= NF-1) {
        pos += NF-1
        if (pos == end) state = "tag"
        next
    }
    while (i <= NF) {
        if (state == "skip") {
            n = end - pos
            if (n > NF-i+1) n = NF-i+1
            pos += n
            i += n
            if (pos == end) state = "tag"
            continue
        }

        b = oct($i)
        i++
        pos++

        if (state == "tag" || state == "inner") {
            if (b != 10) fail()
            if (state == "tag") state = "length"
            else state = "code_length"
            v = 0
            m = 1
        } else if (state == "length" || state == "code_length") {
            v += (b % 128) * m
            if (b >= 128) {
                m *= 128
                if (m > 268435456) fail()
                continue
            }
            if (state == "length") {
                if (v < 1) fail()
                end = pos + v
                state = "inner"
            } else {
                if (v < 1 || v > 128 || pos+v > end) fail()
                remaining = v
                code = ""
                state = "code"
            }
        } else if (state == "code") {
            code = code sprintf("%c", b)
            remaining--
            if (remaining == 0) {
                print tolower(code)
                count++
                state = "skip"
            }
        }
    }
}

END {
    if (!failed) {
        if (!count) fail()
        if (expected != "" && pos != expected) fail()
        if (state != "tag" && !(state == "skip" && pos == end))
            fail()
        print "Total categories: " count
    }
}
