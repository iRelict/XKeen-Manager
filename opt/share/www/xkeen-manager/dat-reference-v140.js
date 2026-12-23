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
        'geosite_refilter.dat': ['refilter', xkmT("domains_from_re_filter_lists")],
        'geoip_refilter.dat': ['refilter', xkmT("ip_addresses_and_subnets_from_re_filter_lists")],
        'geosite_zkeen.dat': ['zkeen', xkmT("xkeen_domain_lists_by_topic")],
        'zkeen.dat': ['zkeen', xkmT("xkeen_domain_lists_by_topic")],
        'geoip_zkeenip.dat': ['zkeen-ip', xkmT("subnets_for_services_hosting_providers_and_cdns")],
        'zkeenip.dat': ['zkeen-ip', xkmT("subnets_for_services_hosting_providers_and_cdns")],
        'geosite_v2fly.dat': ['v2fly-geosite', xkmT("v2fly_domain_categories")],
        // XKeen uses the Loyalsoldier build for this legacy filename.
        'geoip_v2fly.dat': ['loyalsoldier-geoip', xkmT("geographic_and_special_ip_categories")]
    };

    const descriptions = {
        'v2fly-geosite': {
            'category-ads': xkmT("common_advertising_domains"),
            'category-ads-all': xkmT("expanded_list_of_advertising_and_ad_provider_domains"),
            cn: xkmT("mainland_china_website_domains_and_top_level_domains"),
            'geolocation-cn': xkmT("mainland_china_website_domains"),
            'geolocation-!cn': xkmT("website_domains_outside_mainland_china"),
            'tld-cn': xkmT("domains_under_mainland_china_s_top_level_domains")
        },
        'refilter': {refilter: xkmT("re_filter_category")},
        'zkeen': {youtube: xkmT("youtube_domains")},
        'zkeen-ip': {cdn77: xkmT("cdn77_ip_ranges"), youtube: xkmT("youtube_ip_ranges")},
        'v2fly-geoip': {private: xkmT("private_and_local_ip_networks")},
        'loyalsoldier-geoip': {private: xkmT("private_and_local_ip_networks")}
    };

    // ISO 3166-1 alpha-2. Excludes CLDR macroregions and reserved codes.
    const countryCodes = new Set((
        'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
        'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
        'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
        'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS ' +
        'MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS ' +
        'RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW ' +
        'TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
    ).split(' '));
    const regionLocales = xkmLocale() === 'en-US' ? ['en', 'ru'] : ['ru', 'en'];
    const regionNames = typeof Intl.DisplayNames === 'function'
        ? regionLocales.flatMap(locale => ['long', 'short'].map(style =>
            new Intl.DisplayNames([locale], {type:'region', style, fallback:'none'})))
        : [];
    const countries = new Map();

    function isCountry(code) {
        return countryCodes.has(code.toUpperCase());
    }

    function country(code) {
        const iso = code.toUpperCase();
        if (!isCountry(code)) return [];
        if (!countries.has(iso)) {
            countries.set(iso, regionNames.map(names => names.of(iso)).filter(Boolean));
        }
        return countries.get(iso);
    }

    function repositoryLink(id, label = xkmT("official_repository")) {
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
            const id = db.metadata.source === 'repository' ? db.metadata.repositoryId : undefined;
            const description = db.metadata.description || xkmT("no_description");
            return {
                description: Object.hasOwn(repositories, id) ? xkmApiMessage(description) : description,
                id
            };
        }
        const file = [db.file, ...(db.aliases || [])].map(name => name.toLowerCase())
            .find(name => Object.hasOwn(legacy, name));
        const [id, description = xkmT("no_description")] = legacy[file] || [];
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
        const description = annotation || documented || (terms.length ? xkmT("country_code") + terms[0] : '');
        return {description, terms};
    }

    function searchKey(...values) {
        return values.filter(Boolean).join(' ').normalize('NFC').toLowerCase().replace(/ё/g, 'е').trim();
    }

    window.xkmDatReference = {database, category, repositoryLink, searchKey, isCountry};
})();
