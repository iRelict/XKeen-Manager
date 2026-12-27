(() => {
    let queue = Promise.resolve();

    function open(message, kind, initialValue, buttonLabel) {
        return new Promise(resolve => {
            const dialog = document.createElement('dialog');
            dialog.className = 'xkm-modal xkm-message-dialog';
            dialog.setAttribute('aria-labelledby', 'xkm-dialog-message');
            let input;

            function finish(accepted) {
                dialog.close();
                dialog.remove();
                resolve(kind === 'prompt' ? (accepted ? input.value : null) : accepted);
            }

            const form = document.createElement('form');
            form.onsubmit = event => {
                event.preventDefault();
                finish(true);
            };
            const text = document.createElement('p');
            text.id = 'xkm-dialog-message';
            text.textContent = message;
            form.append(text);

            if (kind === 'prompt') {
                input = document.createElement('input');
                input.type = 'text';
                input.value = initialValue;
                input.autofocus = true;
                input.setAttribute('aria-labelledby', text.id);
                form.append(input);
            }

            const actions = document.createElement('div');
            actions.className = 'xkm-dialog-actions';
            if (kind !== 'alert') {
                const cancel = document.createElement('button');
                cancel.type = 'button';
                cancel.textContent = xkmT('cancel');
                cancel.autofocus = kind === 'confirm';
                cancel.onclick = () => finish(false);
                actions.append(cancel);
            }
            const confirm = document.createElement('button');
            confirm.type = 'submit';
            confirm.className = 'primary';
            confirm.textContent = buttonLabel || 'OK';
            actions.append(confirm);
            form.append(actions);
            dialog.append(form);

            dialog.addEventListener('cancel', event => {
                event.preventDefault();
                finish(false);
            });

            document.body.append(dialog);
            dialog.showModal();
            if (input) input.select();
        });
    }

    function ask(message, kind, initialValue = '', buttonLabel) {
        const answer = queue.then(() => open(message, kind, initialValue, buttonLabel));
        queue = answer.catch(() => {});
        return answer;
    }

    window.xkmDialog = {
        alert: message => ask(message, 'alert'),
        confirm: (message, label) => ask(message, 'confirm', '', label),
        prompt: (message, value) => ask(message, 'prompt', value)
    };
})();
