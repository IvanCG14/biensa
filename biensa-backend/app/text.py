import re, unicodedata


def norm(s: str) -> str:
    """Normalización para unicidad de catálogos: sin tildes, minúsculas, espacios colapsados. 'San  Juán' == 'san juan'."""
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", s).strip().lower()
