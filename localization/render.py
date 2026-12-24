"""Generate English and Italian pages from the canonical Russian site."""
from html import escape
from html.parser import HTMLParser
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

from markdown_it import MarkdownIt


SOURCE = Path(__file__).resolve().parent
PAGES = ("index.html", "materials.html", "report.html")
LANGUAGES = {"ru": "Русский", "en": "English", "it": "Italiano"}
LANGUAGE_LABEL = {"ru": "Язык", "en": "Language", "it": "Lingua"}
CYRILLIC = re.compile(r"[А-Яа-яЁё]")
GENERATED = re.compile(r"<!-- locale:start -->.*?<!-- locale:end -->", re.S)
AMOUNT = r"(\$[\d.]+(?:–\$[\d.]+)?)"
MAIN_COST = re.compile(
    rf"API-эквивалент основного прогона {AMOUNT}\. Доработка {AMOUNT}\. "
    rf"Итого за серию 21 декабря {AMOUNT}\."
)
CLAUDE_COST = re.compile(
    rf"Дополнительная серия Claude Code использовала включённую квоту Pro\. "
    rf"API-эквивалент Opus 5\.6 составил {AMOUNT}\. "
    rf"Нижняя оценка API-эквивалента Sonnet 5\.6 по сохранённым ответам составила {AMOUNT}\. "
    rf"API-эквивалент Sonnet 5\.5 составил {AMOUNT}\. API-эквивалент Opus 5\.5 составил {AMOUNT}\."
)
QUOTED_GAME = re.compile(r"Играть в «(.+)»")
DECEMBER_DATE = re.compile(r"(\d+(?:–\d+)?) декабря( 2026)?")


def read_messages():
    messages = {}
    for line in (SOURCE / "messages.tsv").read_text().splitlines():
        russian, english, italian = line.split("\t")
        if russian in messages:
            raise ValueError(f"Duplicate translation key: {russian}")
        messages[russian] = {"en": english, "it": italian}
    return messages


class Language:
    def __init__(self, code, messages):
        self.code = code
        self.messages = messages

    def choose(self, english, italian):
        return english if self.code == "en" else italian

    def translate(self, text):
        if not CYRILLIC.search(text):
            return text

        key = " ".join(text.split())
        translation = self.lookup(key)
        leading = text[:len(text) - len(text.lstrip())]
        trailing = text[len(text.rstrip()):]
        return leading + translation + trailing

    def lookup(self, key):
        if key in self.messages:
            return self.messages[key][self.code]
        if " · " in key and not key.startswith("Текстовый ввод"):
            return " · ".join(self.translate(part) for part in key.split(" · "))
        if m := DECEMBER_DATE.fullmatch(key):
            day, year = m.groups()
            return self.choose(f"{day} December{year or ''}", f"{day} dicembre{year or ''}")
        if re.fullmatch(r"(?:(\d+) ч )?(\d+) мин(?: (\d+) с)?", key):
            return key.replace(" ч", " h").replace(" мин", " min").replace(" с", " s")
        if m := QUOTED_GAME.fullmatch(key):
            title = self.lookup(m[1])
            return self.choose(f"Play {title}", f"Gioca a {title}")
        if m := MAIN_COST.fullmatch(key):
            initial, revisions, total = m.groups()
            return self.choose(
                f"Main-run API equivalent: {initial}. Revisions: {revisions}. December 21 total: {total}.",
                f"Costo equivalente API della serie principale: {initial}. Revisioni: {revisions}. Totale del 21 dicembre: {total}.",
            )
        if m := CLAUDE_COST.fullmatch(key):
            opus56, sonnet56, sonnet55, opus55 = m.groups()
            return self.choose(
                f"The additional Claude Code series used included Pro quota. The API equivalents were "
                f"{opus56} for Opus 5.6, at least {sonnet56} for Sonnet 5.6 based on saved responses, "
                f"{sonnet55} for Sonnet 5.5, and {opus55} for Opus 5.5.",
                f"La serie aggiuntiva con Claude Code ha usato la quota inclusa nell’abbonamento Pro. "
                f"I costi equivalenti API sono {opus56} per Opus 5.6, almeno {sonnet56} per Sonnet 5.6 in base alle risposte conservate, "
                f"{sonnet55} per Sonnet 5.5 e {opus55} per Opus 5.5.",
            )
        raise ValueError(f"Missing {self.code} translation: {key}")


class PageTranslator(HTMLParser):
    def __init__(self, language):
        super().__init__()
        self.language = language
        self.output = []

    def translate(self, document):
        self.feed(document)
        self.close()
        return "".join(self.output)

    def handle_decl(self, decl):
        self.output.append(f"<!{decl}>")

    def handle_endtag(self, tag):
        self.output.append(f"</{tag}>")

    def handle_starttag(self, tag, attrs):
        self.starttag(tag, attrs, ">")

    def handle_startendtag(self, tag, attrs):
        self.starttag(tag, attrs, "/>")

    def starttag(self, tag, attrs, close):
        rendered = [f"<{tag}"]
        for key, value in attrs:
            if value is None:
                rendered.append(f" {key}")
                continue
            if key == "lang" and tag == "html":
                value = self.language.code
            elif key in ("href", "src", "data-game", "data-details"):
                url = urlsplit(value)
                if url.path and url.path not in PAGES and not url.scheme and not url.netloc and not url.path.startswith("/"):
                    value = "../" + value
            elif key in ("alt", "aria-label", "title"):
                value = self.language.translate(value)
            rendered.append(f' {key}="{escape(value, quote=True)}"')
        rendered.append(close)
        self.output.append("".join(rendered))

    def handle_data(self, data):
        self.output.append(escape(self.language.translate(data), quote=False))


def generated(content):
    return f"<!-- locale:start -->{content}<!-- locale:end -->"


def with_language_links(document, page, code):
    def href(target):
        if target == code:
            return page
        if code == "ru":
            return f"{target}/{page}"
        if target == "ru":
            return f"../{page}"
        return f"../{target}/{page}"

    alternates = "".join(
        f'<link rel="alternate" hreflang="{target}" href="{href(target)}">'
        for target in LANGUAGES
    )
    alternates += f'<link rel="alternate" hreflang="x-default" href="{href("ru")}">'
    script = "locale.js" if code == "ru" else "../locale.js"
    links = []
    for target, label in LANGUAGES.items():
        current = ' aria-current="page"' if target == code else ""
        links.append(
            f'<a data-language-link href="{href(target)}" hreflang="{target}" lang="{target}"'
            f' aria-label="{label}"{current}>{target.upper()}</a>'
        )
    switcher = f'<nav class="language-switch" aria-label="{LANGUAGE_LABEL[code]}">{"".join(links)}</nav>'
    document = document.replace("</head>", generated(alternates + f'<script src="{script}" defer></script>') + "</head>", 1)
    return document.replace("</nav></div></header>", "</nav>" + generated(switcher) + "</div></header>", 1)


def translated_materials(document, output, language):
    locale = language.code
    assets = output / "materials"
    assets.mkdir(exist_ok=True)
    brief = (SOURCE / f"brief.{locale}.md").read_text()
    prompt = (SOURCE / f"prompt.{locale}.txt").read_text()
    (assets / "brief.md").write_text(brief)
    (assets / "prompt.txt").write_text(prompt)
    markdown = MarkdownIt("commonmark", {"html": False})
    nested = re.sub(r"^#{1,4}(?= )", lambda match: "#" * (len(match[0]) + 2), brief, flags=re.MULTILINE)
    document = document.replace("__BRIEF_TRANSLATION__", markdown.render(nested))
    document = document.replace("__PROMPT_TRANSLATION__", escape(prompt.rstrip()))
    label = language.choose("Russian original", "Originale russo")
    note = language.choose(
        "The brief and prompt below are translations. The original Russian files were used in the experiment.",
        "Il brief e il prompt qui sotto sono traduzioni. Nell’esperimento sono stati usati i file originali in russo.",
    )
    document = document.replace('<nav class="material-links"', f'<p>{note}</p><nav class="material-links"', 1)
    for name in ("brief.md", "prompt.txt"):
        document = re.sub(
            rf'(<a href=")\.\./materials/{re.escape(name)}(" download>[^<]+</a>)',
            rf'\g<1>materials/{name}\g<2> <a href="../materials/{name}" lang="{locale}" download>{label}</a>',
            document,
            count=1,
        )
    return document


def build_localized(public):
    public = Path(public)
    messages = read_messages()
    for page in PAGES:
        source_path = public / page
        document = GENERATED.sub("", source_path.read_text())
        source_path.write_text(with_language_links(document, page, "ru"))

        if page == "materials.html":
            document = re.sub(r'(<article class="brief-text">).*?(</article>)', r'\1__BRIEF_TRANSLATION__\2', document, count=1, flags=re.S)
            document = re.sub(r'(<pre tabindex="0"><code>).*?(</code></pre>)', r'\1__PROMPT_TRANSLATION__\2', document, count=1, flags=re.S)
        for locale in ("en", "it"):
            output = public / locale
            output.mkdir(exist_ok=True)
            language = Language(locale, messages)
            translated = PageTranslator(language).translate(document)
            if page == "materials.html":
                translated = translated_materials(translated, output, language)
            (output / page).write_text(with_language_links(translated, page, locale))

    (public / "locale.js").write_text((SOURCE / "locale.js").read_text())


if __name__ == "__main__":
    build_localized(Path(sys.argv[1]) if len(sys.argv) > 1 else SOURCE.parent / "public")
