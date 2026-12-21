def digit: . >= 48 and . <= 57;
def lower: . >= 97 and . <= 122;
def upperhex: . >= 65 and . <= 70;
def lowerhex: . >= 97 and . <= 102;

type == "object" and

(.url |
    type == "string" and
    length <= 2048 and
    startswith("https://") and
    (explode | all(.[]; . >= 33 and . <= 126))
) and

(.slug |
    type == "string" and
    length >= 1 and length <= 48 and
    (explode | .[0] | digit or lower) and
    (explode | all(.[]; digit or lower or . == 45 or . == 95))
) and

(.description |
    type == "string" and
    length <= 300 and
    (explode | all(.[]; . >= 32 and . != 127))
) and

(.sha256 |
    type == "string" and
    (
        . == "" or
        (
            length == 64 and
            (explode | all(.[]; digit or upperhex or lowerhex))
        )
    )
)
