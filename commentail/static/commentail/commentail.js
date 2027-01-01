/* Progressive HTML interactions; the same endpoints work without JavaScript. */
(() => {
  /** @typedef {Record<string, string | boolean>} DraftValues */
  /**
   * @typedef {Object} UpdateOptions
   * @property {FormData} [body] A POST payload; absence selects reading navigation.
   * @property {string} [focus] Field to focus after server errors/results take priority.
   * @property {boolean} [keepDraft] Preserve both independent composers.
   * @property {boolean} [reply] Preserve the main draft after replying.
   * @property {boolean} [editing] Preserve other composers while saving an edit.
   * @property {boolean} [editFocus] Prefer the inline editor's requested field.
   * @property {HTMLElement} [anchor] Keep this article at its current viewport position.
   */

  // Providers are loaded only when an explicitly configured form needs them.
  const providerLoads = new Map();
  const providerWidgets = new WeakMap();
  const providers = {
    google: { global: "grecaptcha", callback: "commentailGoogleCaptchaReady", src: "https://www.google.com/recaptcha/api.js?render=explicit&onload=commentailGoogleCaptchaReady" },
    yandex: { global: "smartCaptcha", callback: "commentailYandexCaptchaReady", src: "https://smartcaptcha.cloud.yandex.ru/captcha.js?render=onload&onload=commentailYandexCaptchaReady" },
  };
  const loadProvider = (name) => {
    const spec = providers[name];
    if (!spec) return Promise.reject(new Error("Unknown CAPTCHA provider"));
    if (window[spec.global]?.render) return Promise.resolve(window[spec.global]);
    if (providerLoads.has(name)) return providerLoads.get(name);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        delete window[spec.callback];
        if (ok && window[spec.global]?.render) resolve(window[spec.global]);
        else {
          script.remove();
          providerLoads.delete(name);
          reject(new Error("CAPTCHA unavailable"));
        }
      };
      const timeout = setTimeout(() => finish(false), 15000);
      window[spec.callback] = () => finish(true);
      script.src = spec.src;
      script.async = true;
      script.onerror = () => finish(false);
      document.head.append(script);
    });
    providerLoads.set(name, promise);
    return promise;
  };
  const releaseCaptchas = (root) => {
    root.querySelectorAll("[data-commentail-provider]").forEach((node) => {
      const widget = providerWidgets.get(node);
      if (!widget) return;
      widget.active = false;
      if (widget.id !== undefined) {
        try {
          if (node.dataset.commentailProvider === "yandex") widget.api.destroy(widget.id);
          else widget.api.reset(widget.id);
        } catch (_error) {
          // A provider cleanup failure must not prevent local draft recovery.
        }
      }
      providerWidgets.delete(node);
    });
  };
  const mountCaptchas = (root) => {
    root.querySelectorAll("[data-commentail-provider]").forEach((node) => {
      if (providerWidgets.has(node)) return;
      const state = { active: true };
      providerWidgets.set(node, state);
      const answer = node.querySelector('[name="answer"]');
      const status = node.querySelector("[data-commentail-provider-status]");
      const retry = node.querySelector("[data-commentail-provider-retry]");
      const prompt = status.textContent;
      const clear = (message, failed = false) => {
        if (!state.active) return;
        answer.value = "";
        status.textContent = message;
        if (retry) retry.hidden = !failed;
      };
      loadProvider(node.dataset.commentailProvider).then((api) => {
        if (!state.active || !node.isConnected) return;
        state.api = api;
        const options = {
          sitekey: node.dataset.sitekey,
          callback: (token) => {
            if (!state.active) return;
            answer.value = token;
            status.textContent = "";
            if (retry) retry.hidden = true;
          },
        };
        if (node.dataset.commentailProvider === "google") {
          options.size = node.clientWidth > 0 && node.clientWidth < 304 ? "compact" : "normal";
          options["expired-callback"] = () => clear(prompt);
          options["error-callback"] = () => clear(node.dataset.error, true);
        }
        state.id = api.render(node.querySelector("[data-commentail-provider-widget]"), options);
        if (node.dataset.commentailProvider === "yandex") {
          api.subscribe(state.id, "token-expired", () => clear(prompt));
          api.subscribe(state.id, "network-error", () => clear(node.dataset.error, true));
          api.subscribe(state.id, "javascript-error", () => clear(node.dataset.error, true));
        }
      }).catch(() => clear(node.dataset.error, true));
    });
  };

  const announcements = new WeakMap();
  /** @type {WeakMap<HTMLElement, Set<Promise<void>>>} */
  const pendingReactions = new WeakMap();
  let editorLoad;
  let editorReady = false;
  const syncEditors = (root, validate = false) => window.CommentailEditors?.sync(root, validate) ?? true;
  const releaseEditors = root => window.CommentailEditors?.destroy(root);
  const mountRichEditors = (root) => {
    const node = [...root.querySelectorAll('[data-editor-settings]')]
      .find(item => JSON.parse(item.dataset.editorSettings).guest === "visual");
    if (!node) return;
    if (editorReady) { window.CommentailEditors.mount(root); return; }
    if (!editorLoad) editorLoad = new Promise((resolve, reject) => {
      let active = true;
      let stylesLoaded = false, scriptLoaded = false;
      const script = document.createElement("script");
      script.src = node.dataset.editorAsset;
      const locale = document.createElement("script");
      const localeURL = node.dataset.editorLocale;
      if (localeURL) locale.src = localeURL;
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = node.dataset.editorCss;
      const fail = () => {
        if (!active) return;
        active = false;
        clearTimeout(timeout);
        editorLoad = null;
        script.remove();
        locale.remove();
        css.remove();
        reject(new Error("Editor unavailable"));
      };
      const timeout = setTimeout(fail, 15000);
      // CSS preserves whitespace and hides the inactive source. Treat it as a
      // required resource, including when a failed attempt already loaded JS.
      const ready = () => {
        if (!active || !stylesLoaded || !scriptLoaded) return;
        if (!window.CommentailEditors) { fail(); return; }
        active = false;
        editorReady = true;
        clearTimeout(timeout);
        resolve();
      };
      script.onload = () => { scriptLoaded = true; ready(); };
      script.onerror = fail;
      css.onload = () => { stylesLoaded = true; ready(); };
      css.onerror = fail;
      locale.onerror = fail;
      locale.onload = () => { if (active) document.head.append(script); };
      document.head.append(css);
      document.head.append(localeURL ? locale : script);
    });
    editorLoad.then(() => window.CommentailEditors.mount(root)).catch(() => {
      // The native textarea is still usable; no draft is replaced on load failure.
    });
  };

  const announcementFor = (block) => {
    let node = announcements.get(block);
    if (!node) {
      node = document.createElement("p");
      node.className = "commentail-announcement";
      node.setAttribute("role", "status");
      node.setAttribute("aria-atomic", "true");
      if (block.lang) node.lang = block.lang;
      block.before(node);
      announcements.set(block, node);
    }
    node.textContent = "";
    return node;
  };
  const enhance = (root) => {
    mountCaptchas(root);
    mountRichEditors(root);
    root.querySelectorAll("input[data-commentail-name-limit]").forEach((field) => {
      // Native maxlength counts UTF-16 units and would reject valid Unicode names.
      // Older browsers retain the authoritative server validation.
      if (typeof Intl === "undefined" || !Intl.Segmenter) return;
      const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
      const validate = () => {
        const length = [...segmenter.segment(field.value.trim())].length;
        field.setCustomValidity(length > Number(field.dataset.commentailNameLimit)
          ? field.dataset.commentailNameError : "");
      };
      field.addEventListener("input", validate);
      validate();
    });
    root.querySelectorAll("textarea.commentail-input").forEach((field) => {
      const resize = () => {
        field.style.height = "auto";
        const style = window.getComputedStyle(field);
        // scrollHeight includes padding, while CSS height follows box-sizing.
        const adjustment = style.boxSizing === "border-box"
          ? parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)
          : -parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
        field.style.height = `${Math.ceil(field.scrollHeight + adjustment)}px`;
      };
      field.addEventListener("input", resize);
      resize();
    });
    root.querySelectorAll(".commentail-avatar-image").forEach((image) => {
      image.addEventListener("error", () => image.remove());
      if (image.complete && !image.naturalWidth) image.remove();
    });
  };
  // Server forms remain a native fallback; mount only the active reply inline.
  // Its independent main ticket avoids deduplicating a different main comment.
  const mountReply = (block) => {
    const form = block.querySelector(".commentail-form[data-reply-to]");
    if (!form?.dataset?.replyTo) return;
    const target = block.querySelector(`#commentail-${form.dataset.replyTo} .commentail-content`);
    const template = block.querySelector(".commentail-main-template");
    if (!target || !template) return;
    form.before(template.content.firstElementChild.cloneNode(true));
    target.append(form);
    form.classList.add("commentail-reply-form");
    const error = block.querySelector('.commentail-error[role="alert"]:not(.commentail-network-error)');
    if (error) form.prepend(error);
    const network = block.querySelector(".commentail-network-error");
    if (network) form.prepend(network);
  };
  const mountEditor = (block) => {
    const editor = block.querySelector(".commentail-edit-form");
    const network = block.querySelector(".commentail-network-error");
    if (editor?.dataset?.editComment && network) editor.prepend(network);
  };
  const draft = (block, reply = false) => {
    syncEditors(block);
    /** @type {DraftValues} */
    const values = {};
    const selector = reply ? '.commentail-form[data-reply-to] [name]' : '.commentail-form:not([data-reply-to]) [name]';
    block.querySelectorAll(selector).forEach((field) => {
      if (["text", "name", "email", "subscribe"].includes(field.name)) {
        values[field.name] = field.type === "checkbox" ? field.checked : field.value;
      }
    });
    return values;
  };
  const restoreDraft = (block, values, reply = false) => {
    const selector = reply ? '.commentail-form[data-reply-to] [name]' : '.commentail-form:not([data-reply-to]) [name]';
    block.querySelectorAll(selector).forEach((field) => {
      if (!(field.name in values)) return;
      if (field.type === "checkbox") field.checked = values[field.name];
      else field.value = values[field.name];
    });
  };
  const mountPendingReplies = (block) => {
    block.querySelectorAll(".commentail-pending").forEach((item) => {
      const identifier = item.id?.replace("commentail-private-", "");
      const target = (identifier && block.querySelector(`#commentail-${identifier} .commentail-content`))
        || (item.dataset?.replyTo && block.querySelector(`#commentail-${item.dataset.replyTo} .commentail-content`));
      if (target) target.append(item);
    });
  };
  const reveal = (element) => {
    // A cached editor mounts synchronously before navigation restores focus.
    // Its POST textarea is hidden; focus the visible editing surface instead.
    if (element.hidden) {
      element = element.closest?.('[data-editor-settings]')
        ?.querySelector('[data-editor-root]:not([hidden])') || element;
    }
    element.focus({ preventScroll: true });
    const rect = element.getBoundingClientRect();
    if (rect.top < 16 || rect.bottom > window.innerHeight - 16) {
      element.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  };
  const focusContent = (element) => {
    if (!element) return;
    // Programmatic focus must not add reading targets to the normal Tab order.
    element.setAttribute("tabindex", "-1");
    reveal(element);
  };
  // Replacing a widget must not reset the reader's position in the host page.
  const viewportAnchor = (block, preferred) => {
    const element = preferred?.id ? preferred : [...block.querySelectorAll(".commentail-comment")]
      .find((item) => item.getBoundingClientRect().bottom > 0);
    return element ? { id: element.id, top: element.getBoundingClientRect().top } : null;
  };
  const restorePosition = (block, anchor) => {
    const element = anchor && block.querySelector(`#${anchor.id}`);
    if (element) window.scrollBy({ top: element.getBoundingClientRect().top - anchor.top, behavior: "instant" });
  };

  /** Carry live composer state and every open signed window into one navigation. */
  const readingDestination = (block, destination, body, editing) => {
    // Public ticket IDs carry only server-checked age, never submission keys.
    for (const [selector, parameter] of [[".commentail-form:not([data-reply-to])", "form_age"], [".commentail-form[data-reply-to]", "reply_age"]]) {
      const age = block.querySelector(`${selector} [name="form_age"]`);
      if (age?.value) destination.searchParams.set(parameter, age.value);
    }
    if (body) {
      const activeReply = block.querySelector(".commentail-form[data-reply-to]");
      if (editing && activeReply?.dataset?.replyTo) destination.searchParams.set("reply_to", activeReply.dataset.replyTo);
      const activeEdit = block.querySelector(".commentail-edit-form");
      if (!editing && activeEdit?.dataset?.editComment) destination.searchParams.set("edit_comment", activeEdit.dataset.editComment);
    }
    // Carry each open thread's signed window through GETs and POST redirects.
    if (!destination.searchParams.has("window") && block.dataset.window) {
      destination.searchParams.set("window", block.dataset.window);
    }
    const threads = new Set(destination.searchParams.getAll("thread"));
    const windows = new Set(destination.searchParams.getAll("replies"));
    const requestedThread = destination.searchParams.get("thread");
    block.querySelectorAll(".commentail-replies[data-open]").forEach((item) => {
      threads.add(item.dataset.thread);
      if (item.dataset.window && item.dataset.thread !== requestedThread) windows.add(item.dataset.window);
    });
    destination.searchParams.delete("thread");
    destination.searchParams.delete("replies");
    threads.forEach((value) => destination.searchParams.append("thread", value));
    windows.forEach((value) => destination.searchParams.append("replies", value));
  };

  /** Copy drafts at response time, including typing that happened during fetch. */
  const preserveDrafts = (block, next, { editing, keepDraft, reply }) => {
    const previousEditor = block.querySelector(".commentail-edit-form");
    const nextEditor = next.querySelector(".commentail-edit-form");
    if (!editing && previousEditor?.dataset?.editComment && previousEditor.dataset.editComment === nextEditor?.dataset?.editComment) {
      nextEditor.querySelector('[name="text"]').value = previousEditor.querySelector('[name="text"]').value;
    }

    if (keepDraft || reply || editing) restoreDraft(next, draft(block));
    if (keepDraft) {
      const previousReply = draft(block, true);
      const main = draft(block);
      restoreDraft(next, Object.keys(previousReply).length ? previousReply : {
        name: main.name || "", email: main.email || "",
      }, true);
    }
  };

  /**
   * Replace one same-origin widget with server HTML; never automatically replay a POST.
   * @param {HTMLElement} block
   * @param {string} url
   * @param {UpdateOptions} options
   */
  const update = async (block, url, { body, focus, keepDraft = false, reply = false, editing = false, editFocus = false, anchor } = {}) => {
    if (block.getAttribute("aria-busy") === "true") return;
    const destination = new URL(url, window.location.href);
    if (destination.origin !== window.location.origin) return;

    // A live region must already exist outside the replaced subtree.
    const announcement = body ? announcementFor(block) : announcements.get(block);
    readingDestination(block, destination, body, editing);

    const previousMessages = new Set([...block.querySelectorAll(".commentail-comment")].map((item) => item.id));
    const previousPrivate = new Set([...block.querySelectorAll(".commentail-pending")].map((item) => item.id));
    block.setAttribute("aria-busy", "true");

    // A replacement widget must read the outcomes of votes already in flight.
    // Other discussions stay independent and a rejected vote cannot block Reply.
    const votes = pendingReactions.get(block);
    if (votes?.size) await Promise.allSettled(votes);

    const alert = block.querySelector(".commentail-network-error");
    if (alert) alert.hidden = true;
    const controls = [...block.querySelectorAll('button, input[type="submit"]')];
    const previouslyDisabled = controls.map((button) => button.disabled);
    controls.forEach((button) => { button.disabled = true; });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(destination, {
        method: body ? "POST" : "GET", body,
        credentials: "same-origin", mode: "same-origin", cache: "no-store",
        signal: controller.signal,
      });
      if (![200, 400, 403].includes(response.status)) throw new Error("Unavailable response");
      const html = new DOMParser().parseFromString(await response.text(), "text/html");
      const next = [...html.querySelectorAll(".commentail[data-discussion]")]
        .find((item) => item.dataset.discussion === block.dataset.discussion);
      if (!next) throw new Error("Missing discussion");
      mountPendingReplies(next);
      mountReply(next);
      mountEditor(next);
      const nextEditor = next.querySelector(".commentail-edit-form");
      if (!syncEditors(block)) return;
      preserveDrafts(block, next, { editing, keepDraft, reply });

      const position = viewportAnchor(block, anchor);
      releaseCaptchas(block);
      releaseEditors(block);
      block.replaceWith(next);
      if (announcement) announcements.set(next, announcement);
      enhance(next);
      restorePosition(next, position);

      const error = next.querySelector('[role="alert"]:not([hidden])');
      const composer = next.querySelector(".commentail-reply-form");
      const active = (editing || editFocus) && nextEditor?.dataset?.editComment
        ? nextEditor : composer?.dataset?.replyTo ? composer : next;
      const field = focus && active.querySelector(`.commentail-form [name="${focus}"], [name="${focus}"]`);
      const added = [...next.querySelectorAll(".commentail-comment")].find((item) => !previousMessages.has(item.id));
      const accepted = [...next.querySelectorAll(".commentail-pending")].find((item) => !previousPrivate.has(item.id));
      const result = new URL(response.url || destination, window.location.href);
      const targetURL = body ? result : destination;
      const rawIdentifier = targetURL.hash.match(/^#commentail-(\d+)$/)?.[1] || (body ? targetURL.searchParams.get("target") : null);
      const identifier = /^\d+$/.test(rawIdentifier || "") ? rawIdentifier : null;
      const exact = identifier && (next.querySelector(`#commentail-${identifier}`) || next.querySelector(`#commentail-private-${identifier}`));
      const submitted = exact || accepted || added;
      const notice = next.querySelector(".commentail-mail-notice");
      if (body && submitted && notice) (submitted.querySelector(".commentail-content") || submitted).append(notice);

      if (editing && response.status === 200 && !nextEditor) {
        const current = new URL(window.location.href);
        current.searchParams.delete("edit_comment");
        current.searchParams.delete("commentail_draft");
        window.history?.replaceState(null, "", current);
      }
      if (error) focusContent(error);
      else if (body && submitted) {
        // VoiceOver does not reliably read an unnamed article after replacement.
        const author = submitted.querySelector("strong")?.textContent?.trim();
        const status = submitted.querySelector(".commentail-status")?.textContent?.trim()
          || next.dataset.publishedLabel;
        if (author && status) submitted.setAttribute("aria-label", `${author}. ${status}`);
        focusContent(submitted);
        if (announcement && author && status) announcement.textContent = `${author}. ${status}`;
      }
      else if (field?.type === "hidden" && focus === "answer") focusContent(active.querySelector("[data-commentail-provider-status]"));
      else if (field) reveal(field);
      else if (exact) focusContent(exact);
      else focusContent(added || next.querySelector(".commentail-header h2"));
    } catch (_error) {
      // Do not replay a POST: the server may already have accepted it. Its form
      // key stays intact so an explicit retry remains deduplicated server-side.
      if (alert) {
        alert.textContent = block.dataset.networkError;
        alert.hidden = false;
        focusContent(alert);
      }
    } finally {
      clearTimeout(timeout);
      block.removeAttribute("aria-busy");
      controls.forEach((button, index) => { button.disabled = previouslyDisabled[index]; });
    }
  };
  /** Replace one vote form without reissuing tickets or touching the drafts. */
  const react = async (form, button) => {
    if (form.getAttribute("aria-busy") === "true") return;
    const body = new FormData(form);
    body.append(button.name, button.value);
    const error = form.querySelector(".commentail-reaction-error");
    error.hidden = true;
    form.setAttribute("aria-busy", "true");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    let message = form.dataset.failed;
    try {
      const response = await fetch(form.action, {
        method: "POST", body, mode: "same-origin", credentials: "same-origin",
        headers: { "X-Requested-With": "XMLHttpRequest" }, signal: controller.signal,
      });
      if (response.status === 429) message = form.dataset.limited;
      if (!response.ok || response.redirected) throw new Error("Reaction unavailable");
      const html = new DOMParser().parseFromString(await response.text(), "text/html");
      const next = html.querySelector("form.commentail-reactions");
      if (!next || next.action !== form.action) throw new Error("Unexpected reaction form");
      const keepFocus = document.activeElement === button;
      form.replaceWith(next);
      if (keepFocus) {
        const selector = button.dataset.reaction === "like" ? '[data-reaction="like"]' : '[data-reaction="dislike"]';
        next.querySelector(selector)?.focus({ preventScroll: true });
      }
    } catch (_error) {
      error.textContent = message;
      error.hidden = false;
    } finally {
      clearTimeout(timeout);
      form.removeAttribute("aria-busy");
    }
  };
  /** Enhance the native tap disclosure, including hearts in replaced vote forms. */
  const enableApprovalTips = () => {
    const selector = "details.commentail-heart";
    // Escape can leave the summary focused. Only close tips opened by hover on leave.
    const hoverTips = new WeakSet();
    const hover = (event) => {
      if (event.pointerType !== "mouse") return;
      const heart = event.target.closest(selector);
      if (!heart || heart.contains(event.relatedTarget)) return;
      if (event.type === "pointerover") {
        if (!heart.open) hoverTips.add(heart);
        heart.open = true;
      } else if (hoverTips.delete(heart)) {
        heart.open = false;
      }
    };
    document.addEventListener("pointerover", hover);
    document.addEventListener("pointerout", hover);
    document.addEventListener("focusin", (event) => {
      const heart = event.target.closest(selector);
      if (heart && event.target.matches(":focus-visible")) {
        hoverTips.delete(heart);
        heart.open = true;
      }
    });
    document.addEventListener("focusout", (event) => {
      const heart = event.target.closest(selector);
      if (heart) heart.open = false;
    });
    document.addEventListener("pointerdown", (event) => {
      document.querySelectorAll("details.commentail-heart[open]").forEach((heart) => {
        if (!heart.contains(event.target)) heart.open = false;
      });
    });
    // Keep the label within the viewport, including when a touch opens it.
    document.addEventListener("toggle", (event) => {
      const heart = event.target;
      if (!heart.open || !heart.matches(selector)) return;
      const label = heart.querySelector("span");
      label.style.marginLeft = "";
      const box = label.getBoundingClientRect();
      const shift = Math.max(0, 8 - box.left) + Math.min(0, document.documentElement.clientWidth - 8 - box.right);
      if (shift) label.style.marginLeft = `${shift}px`;
      heart.toggleAttribute("data-below", heart.getBoundingClientRect().top < box.height + 8);
    }, true);
  };
  const start = () => {
    enableApprovalTips();
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      document.querySelectorAll("details.commentail-heart[open]").forEach((heart) => { heart.open = false; });
      const menu = event.target.closest("details.commentail-menu[open]");
      if (!menu) return;
      event.preventDefault();
      menu.removeAttribute("open");
      reveal(menu.querySelector("summary"));
    });
    if (!window.fetch || !window.DOMParser || !window.AbortController) {
      enhance(document);
      return;
    }
    document.querySelectorAll(".commentail[data-discussion]").forEach((block) => {
      mountPendingReplies(block);
      mountReply(block);
      mountEditor(block);
    });
    enhance(document);
    document.addEventListener("click", (event) => {
      // Hover already opened the tip. Leave taps and keyboard activation native.
      if (event.pointerType === "mouse" && event.target.closest("details.commentail-heart[open] summary")) {
        event.preventDefault();
        return;
      }
      document.querySelectorAll("details.commentail-menu[open]").forEach((menu) => {
        if (!menu.contains(event.target)) menu.removeAttribute("open");
      });
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest("a[data-commentail-navigation]");
      const block = link && link.closest(".commentail[data-discussion]");
      if (!block || new URL(link.href).origin !== window.location.origin) return;
      if (block.getAttribute("aria-busy") === "true") {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      if (link.dataset.commentailEditCancel !== undefined) {
        const editor = link.closest(".commentail-editor");
        const article = link.closest(".commentail-comment");
        if (editor && article) {
          const trigger = block.querySelector(`[data-commentail-edit="${article.id.replace("commentail-", "")}"]`);
          const network = editor.querySelector?.(".commentail-network-error");
          if (network) { network.hidden = true; block.prepend(network); }
          const position = viewportAnchor(block, article);
          releaseEditors(editor);
          editor.remove();
          restorePosition(block, position);
          const current = new URL(window.location.href);
          current.searchParams.delete("edit_comment");
          current.searchParams.delete("commentail_draft");
          window.history?.replaceState(null, "", current);
          const summary = trigger?.closest?.("details.commentail-menu")?.querySelector("summary");
          if (summary || trigger) reveal(summary || trigger);
          return;
        }
      }
      if (link.dataset.commentailCancel !== undefined) {
        const form = link.closest(".commentail-reply-form");
        if (form) {
          const trigger = block.querySelector(`[data-commentail-reply="${form.dataset.replyTo}"]`);
          const network = form.querySelector(".commentail-network-error");
          if (network) { network.hidden = true; block.prepend(network); }
          const position = viewportAnchor(block, form.closest(".commentail-comment"));
          releaseCaptchas(form);
          releaseEditors(form);
          form.remove();
          restorePosition(block, position);
          const current = new URL(window.location.href);
          current.searchParams.delete("reply_to");
          window.history?.replaceState(null, "", current);
          if (trigger) reveal(trigger);
          return;
        }
      }
      const destination = new URL(link.href);
      if (link.dataset.commentailEdit === undefined) {
        const editor = block.querySelector(".commentail-edit-form");
        if (editor?.dataset?.editComment) destination.searchParams.set("edit_comment", editor.dataset.editComment);
        else destination.searchParams.delete("edit_comment");
      }
      // POST fragments have no navigation query; cancelled forms leave stale
      // rendered URLs behind. The live composer is the navigation authority.
      if (link.dataset.commentailReply === undefined) {
        const activeReply = block.querySelector(".commentail-form[data-reply-to]");
        if (activeReply?.dataset?.replyTo) {
          destination.searchParams.set("reply_to", activeReply.dataset.replyTo);
          destination.searchParams.set("target", activeReply.dataset.replyTo);
        } else destination.searchParams.delete("reply_to");
      }
      update(block, destination.href, { focus: link.dataset.commentailFocus, editFocus: link.dataset.commentailEdit !== undefined, keepDraft: true, anchor: link.closest(".commentail-comment") });
    });
    document.addEventListener("submit", async (event) => {
      const form = event.target;
      if (event.submitter?.dataset?.reaction && form.matches("form.commentail-reactions")) {
        const block = form.closest(".commentail[data-discussion]");
        if (!block || new URL(form.action).origin !== window.location.origin) return;
        event.preventDefault();
        if (block.getAttribute("aria-busy") === "true") return;

        const votes = pendingReactions.get(block) || new Set();
        pendingReactions.set(block, votes);
        const vote = react(form, event.submitter);
        votes.add(vote);
        try {
          await vote;
        } finally {
          votes.delete(vote);
        }
        return;
      }

      const block = form.matches(".commentail-form, .commentail-edit-form") && form.closest(".commentail[data-discussion]");
      if (!block || new URL(form.action).origin !== window.location.origin) return;
      event.preventDefault();
      if (!syncEditors(form, event.submitter?.name !== "refresh")) return;
      const body = new FormData(form);
      const button = event.submitter;
      const provider = form.querySelector("[data-commentail-provider]");
      if (button?.name !== "refresh" && provider && !provider.querySelector('[name="answer"]').value) {
        focusContent(provider.querySelector("[data-commentail-provider-status]"));
        return;
      }
      if (button && button.name) body.append(button.name, button.value);
      update(block, form.action, { body, editing: Boolean(form.dataset?.editComment), keepDraft: Boolean(form.dataset?.editComment), reply: Boolean(form.dataset?.replyTo), anchor: form.closest(".commentail-comment"), focus: button?.name === "refresh" ? "answer" : "text" });
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
