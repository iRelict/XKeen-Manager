(() => {
    const repositories = {
        'v2fly-geosite': 'https://github.com/v2fly/domain-list-community',
        'v2fly-geoip': 'https://github.com/v2fly/geoip',
        'loyalsoldier-geosite': 'https://github.com/Loyalsoldier/v2ray-rules-dat',
        'loyalsoldier-geoip': 'https://github.com/Loyalsoldier/v2ray-rules-dat',
        'runetfreedom-geosite': 'https://github.com/runetfreedom/russia-v2ray-rules-dat',
        'runetfreedom-geoip': 'https://github.com/runetfreedom/russia-v2ray-rules-dat',
        'refilter': 'https://github.com/1andrevich/Re-filter-lists',
        'zkeen': 'https://github.com/jameszeroX/zkeen-domains',
        'zkeen-ip': 'https://github.com/jameszeroX/zkeen-ip'
    };

    const legacy = {
        'geosite_refilter.dat': ['refilter', 'Домены из списков Re:filter'],
        'geoip_refilter.dat': ['refilter', 'IP-адреса и подсети из списков Re:filter'],
        'geosite_zkeen.dat': ['zkeen', 'Тематические списки доменов XKeen'],
        'zkeen.dat': ['zkeen', 'Тематические списки доменов XKeen'],
        'geoip_zkeenip.dat': ['zkeen-ip', 'Подсети сервисов, хостингов и CDN'],
        'zkeenip.dat': ['zkeen-ip', 'Подсети сервисов, хостингов и CDN'],
        'geosite_v2fly.dat': ['v2fly-geosite', 'Доменные категории V2Fly'],
        // XKeen uses the Loyalsoldier build for this legacy filename.
        'geoip_v2fly.dat': ['loyalsoldier-geoip', 'Географические и специальные категории IP']
    };

    const descriptions = {
        'v2fly-geosite': {
            'category-ads': 'Распространённые рекламные домены',
            'category-ads-all': 'Расширенный список рекламных доменов и поставщиков рекламы',
            cn: 'Домены сайтов и доменные зоны материкового Китая',
            'geolocation-cn': 'Домены сайтов материкового Китая',
            'geolocation-!cn': 'Домены сайтов за пределами материкового Китая',
            'tld-cn': 'Домены в зонах материкового Китая'
        },
        'refilter': {refilter: 'Категория Re:filter'},
        'zkeen': {youtube: 'Домены YouTube'},
        'zkeen-ip': {cdn77: 'IP-подсети CDN77', youtube: 'IP-подсети YouTube'},
        'v2fly-geoip': {private: 'Частные и локальные IP-сети'},
        'loyalsoldier-geoip': {private: 'Частные и локальные IP-сети'}
    };

    // ISO 3166-1 alpha-2. Excludes CLDR macroregions and reserved codes.
    const countryCodes = new Set((
        'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
        'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
        'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
        'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS ' +
        'MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS ' +
        'RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW ' +
        'TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
    ).split(' '));
    const regionNames = typeof Intl.DisplayNames === 'function'
        ? ['ru', 'en'].flatMap(locale => ['long', 'short'].map(style =>
            new Intl.DisplayNames([locale], {type:'region', style, fallback:'none'})))
        : [];
    const countries = new Map();

    function country(code) {
        const iso = code.toUpperCase();
        if (!countryCodes.has(iso)) return [];
        if (!countries.has(iso)) {
            countries.set(iso, regionNames.map(names => names.of(iso)).filter(Boolean));
        }
        return countries.get(iso);
    }

    function repositoryLink(id, label = 'Официальный репозиторий') {
        if (!Object.hasOwn(repositories, id)) return null;
        const link = document.createElement('a');
        link.href = repositories[id];
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = label;
        return link;
    }

    function database(db) {
        if (db.metadata) {
            return {
                description: db.metadata.description || 'Описание не задано',
                id: db.metadata.source === 'repository' ? db.metadata.repositoryId : undefined
            };
        }
        const file = [db.file, ...(db.aliases || [])].map(name => name.toLowerCase())
            .find(name => Object.hasOwn(legacy, name));
        const [id, description = 'Описание не задано'] = legacy[file] || [];
        return {id, description};
    }

    function category(file, kind, code, annotation, id) {
        const family = id || legacy[file.toLowerCase()]?.[0];
        const known = Object.hasOwn(descriptions, family) ? descriptions[family] : null;
        const codeKey = code.toLowerCase();
        const terms = kind === 'ip' ? country(code) :
            family === 'v2fly-geosite' && ['cn', 'geolocation-cn', 'geolocation-!cn', 'tld-cn'].includes(codeKey)
                ? country('CN') : [];
        const documented = known && Object.hasOwn(known, codeKey) ? known[codeKey] : '';
        const description = annotation || documented || (terms.length ? 'Код страны · ' + terms[0] : '');
        return {description, terms};
    }

    function searchKey(...values) {
        return values.filter(Boolean).join(' ').normalize('NFC').toLowerCase().replace(/ё/g, 'е').trim();
    }

    window.xkmDatReference = {database, category, repositoryLink, searchKey};
})();
