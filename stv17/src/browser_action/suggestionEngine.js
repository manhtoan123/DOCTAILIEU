(function (global) {
    function titleCase(str) {
        if (!str) return '';
        return str.replace(/\w\S*/g, function (txt) {
            return txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase();
        });
    }

    function lowerNLastWord(str, n) {
        if (!str) return '';
        const arr = str.split(' ');
        for (let i = 0; i < n && i < arr.length; i++) {
            arr[arr.length - 1 - i] = arr[arr.length - 1 - i].toLowerCase();
        }
        return arr.join(' ');
    }

    function getEditSuggest(text) {
        const value = String(text || '');
        const hVietConvert = global.STVNameUtils.removeVietnameseDiacritics(value);
        const suggestions = [
            {
                text: titleCase(hVietConvert),
                priority: 5,
                tag: 'name'
            },
            {
                text: lowerNLastWord(titleCase(hVietConvert), 1),
                priority: 4,
                tag: 'name'
            }
        ];

        if (value.length > 0) {
            suggestions.push({
                text: value.charAt(0).toUpperCase() + value.slice(1).toLowerCase(),
                priority: 3,
                tag: 'ucfirst'
            });
        }

        suggestions.push({
            text: hVietConvert,
            priority: 2,
            tag: 'convert'
        });

        suggestions.push({
            text: value,
            priority: 1,
            tag: 'original'
        });

        return suggestions.sort((a, b) => b.priority - a.priority);
    }

    global.STVSuggestionEngine = {
        titleCase,
        lowerNLastWord,
        getEditSuggest
    };
})(window);
