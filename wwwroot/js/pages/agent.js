import { getErrorMessage } from "../components/problem-details.js";
import {
    maxSessions, maxRounds, newId, openDatabase, listSessions, lockSession, loadSession,
    createSession, removeSession, removeLastRound, updateInput, saveRound
} from "../components/agent-store.js";
import { action, element, getHistory, renderRound, requestRound } from "../components/agent-chat.js";

const root = document.querySelector("[data-agent-root]");
const chat = root.querySelector("[data-agent-chat]");
const list = root.querySelector("[data-agent-session-list]");
const composer = root.querySelector("[data-agent-composer]");
const input = root.querySelector("#agent-message");
const submit = root.querySelector("[data-agent-submit]");
const stop = root.querySelector("[data-agent-stop]");
const sessionPanel = root.querySelector(".agent-sessions");
const remove = root.querySelector("[data-agent-delete]");
const compact = matchMedia("(max-width: 52em)");
const create = root.querySelector("[data-agent-new-session]");
const settings = root.querySelector("[data-agent-provider]");
const endpoint = root.querySelector("#agent-endpoint");
const model = root.querySelector("#agent-model");
const key = root.querySelector("#agent-api-key");
const notice = root.querySelector("[data-agent-notice]");
const status = root.querySelector("[data-agent-status]");
const canLockSession = window.isSecureContext && Boolean(navigator.locks);
const activeKey = "deviceStatusBeacon.agent.activeSession.v2";
const providerKey = "deviceStatusBeacon.agent.provider.v2";
const secretKey = "deviceStatusBeacon.agent.apiKey.v2";

let sessions = [];
let session = null;
let rounds = [];
let releaseLock;
let controller = null;
let busy = false;
let editing = false;
let damaged = false;
let keyEndpoint = "";
let draftWrite = Promise.resolve();
let storageReady = false;

function storedConfig(storage, name) {
    try {
        return JSON.parse(storage.getItem(name));
    } catch {
        return null;
    }
}

// 接口和模型可在浏览器中复用，密钥仅限当前账号和当前标签页的指定地址
function readSettings() {
    const config = storedConfig(localStorage, providerKey);
    endpoint.value = config?.endpoint ?? "https://api.deepseek.com";
    model.value = config?.model ?? "deepseek-flash";
    keyEndpoint = endpoint.value.trim();
    const secret = storedConfig(sessionStorage, secretKey);
    if (secret?.userId === root.dataset.userId && secret.endpoint === keyEndpoint) {
        key.value = secret.apiKey;
    } else {
        sessionStorage.removeItem(secretKey);
    }
    settings.open = !key.value;
}

function saveSettings() {
    const address = endpoint.value.trim();
    if (address !== keyEndpoint) {
        keyEndpoint = address;
        key.value = "";
    }
    const provider = { endpoint: address, model: model.value.trim() };
    localStorage.setItem(providerKey, JSON.stringify(provider));
    if (key.value.trim()) {
        sessionStorage.setItem(secretKey, JSON.stringify({
            userId: root.dataset.userId, endpoint: address, apiKey: key.value.trim()
        }));
    } else {
        sessionStorage.removeItem(secretKey);
    }
    showModel();
    return { ...provider, apiKey: key.value.trim() };
}

function showModel() {
    const name = session?.lastRound ? session.model : model.value.trim();
    const address = session?.lastRound ? session.endpoint : endpoint.value.trim();
    const host = URL.parse?.(address)?.host;
    root.querySelector("[data-agent-model]").textContent = [name || "请设置模型", host].filter(Boolean).join(" · ");
}

function report(text = "", error = false) {
    status.textContent = text;
    status.classList.toggle("agent-error", error);
}

// 串行处理会话切换、分叉、删除与发送，发送中的新草稿仍可独立保存
async function run(operation) {
    if (busy) {
        return;
    }
    busy = true;
    updateControls();
    try {
        await draftWrite;
        await operation();
    } catch (error) {
        report(getErrorMessage(error, "无法读写本地会话，请检查浏览器存储权限和剩余空间。"), true);
    } finally {
        busy = false;
        updateControls();
    }
}

function updateControls() {
    const full = sessions.length >= maxSessions;
    const limit = session?.lastRound >= maxRounds && !editing;
    const unresolved = session?.pending && !controller;
    create.disabled = busy || full || !storageReady;
    remove.disabled = busy || !session;
    list.inert = busy;
    settings.inert = busy;
    root.querySelector("[data-agent-count]").textContent = `${sessions.length} / ${maxSessions}`;
    root.querySelector("[data-agent-limit]").hidden = !full;
    root.querySelector("[data-agent-edit]").hidden = !editing || !!controller;
    root.querySelector("[data-agent-round-count]").textContent = session ? `${session.lastRound} / ${maxRounds} 轮` : "";
    root.querySelector("[data-agent-title]").textContent = session?.title || (session ? "新会话" : "请选择会话");
    input.disabled = !session;
    input.inert = busy && !controller;
    input.readOnly = damaged || !!limit;
    submit.disabled = busy || !session || damaged || !!limit || !!unresolved || !input.value.trim();
    submit.textContent = editing ? "重新发送" : "发送";
    submit.hidden = !!controller;
    stop.hidden = !controller;
    stop.disabled = !!controller?.signal.aborted;
    notice.inert = busy;
    chat.querySelectorAll("button").forEach(button => {
        button.disabled = busy || (button.dataset.fork !== undefined && full);
    });
    showModel();
}

function renderList(active) {
    list.replaceChildren();
    for (const item of sessions) {
        const button = action("", () => run(() => selectSession(item.id)), "agent-session");
        button.setAttribute("aria-current", String(active === item.id));
        button.title = item.title || "新会话";
        button.append(element("span", "agent-session__title", button.title),
            element("span", "agent-session__meta", `${item.lastRound} 轮`));
        list.append(button);
    }
    const selected = list.querySelector('[aria-current="true"]');
    if (selected) {
        list.scrollTop = Math.max(0, selected.offsetTop - list.clientHeight + selected.offsetHeight);
    }
}

// 首个坏轮次之后的内容仍可查看，但只能从连续完好的前缀分叉
function renderChat() {
    chat.replaceChildren();
    if (!session) {
        return;
    }
    if (!rounds.length) {
        const empty = element("div", "agent-empty");
        empty.append(element("h3", "", "想了解哪些设备？"),
            element("p", "subtext", "选择一个问题开始，或在下方直接提问。"));
        for (const question of ["最近有哪些设备上报了状态？", "汇总设备的启用和近期活跃情况", "查看最近上报的设备及其日志"]) {
            empty.append(action(question, () => {
                if (input.value && !confirm("用示例问题替换当前草稿？")) {
                    return;
                }
                setInput(question);
            }, "agent-suggestion"));
        }
        chat.append(empty);
    }

    let intact = true;
    for (const [index, round] of rounds.entries()) {
        if (!round) {
            intact = false;
            chat.append(element("div", "agent-notice", `第 ${index + 1} 轮缺失或损坏，无法显示。`));
            continue;
        }

        const buttons = [];
        if (intact) {
            const fork = action("从此处分叉", () => run(() => newSession(round.number)));
            fork.dataset.fork = "";
            buttons.push(fork);
        }
        if (!damaged && !session.pending && round.number === session.lastRound) {
            buttons.push(action("编辑问题", () => {
                if (!input.value || input.value === round.userText || confirm("用最后一个问题替换当前草稿？")) {
                    setInput(round.userText, true);
                }
            }));
            buttons.push(action("删除本轮", () => run(deleteRound), "agent-action agent-delete"));
        }
        chat.append(renderRound(round, buttons));
    }
    // 长回答从开头展示，短回答与对应的用户问题一起留在视野内
    const answer = chat.lastElementChild?.querySelector(".agent-message--assistant");
    chat.scrollTop = answer ? answer.offsetTop : chat.scrollHeight;
}

function showNotice(text = "", ...actions) {
    notice.hidden = !text;
    notice.replaceChildren(text, ...actions);
}

function sessionNotice() {
    if (damaged) {
        showNotice("会话存在缺失或损坏的轮次，已设为只读。可从损坏前的回答分叉，或删除整个会话。");
    } else if (session.pending) {
        showNotice("上次请求未完成，请选择恢复或丢弃上次的问题。", action("恢复上次问题", () => run(() => resolvePending(true))),
            action("丢弃上次问题", () => run(() => resolvePending(false))));
    } else if (session.lastRound >= maxRounds && !editing) {
        showNotice("本会话已满 20 轮。可编辑或删除最后一轮，也可以新建会话。");
    } else {
        showNotice();
    }
}

async function newSession(last = 0) {
    if (sessions.length >= maxSessions) {
        throw new Error("已达会话数量上限，请先删除一个会话。");
    }
    const id = await createSession(last ? session : null, last);
    await selectSession(id);
    if (last) {
        report(`已复制前 ${last} 轮，对原会话的修改不会影响此分支。`);
    }
}

async function selectSession(id) {
    releaseLock?.();
    releaseLock = null;
    session = null;
    rounds = [];
    damaged = editing = false;
    input.value = "";
    report();
    showNotice();
    chat.replaceChildren();
    sessions = await listSessions();
    if (!sessions.some(item => item.id === id)) {
        id = sessions[0]?.id;
    }
    if (!id) {
        sessionPanel.open = true;
        renderList();
        chat.append(element("p", "subtext", "暂无会话，请新建会话。"));
        return;
    }

    renderList(id);
    if (canLockSession) {
        releaseLock = await lockSession(id);
        if (!releaseLock) {
            sessionPanel.open = true;
            showNotice("此会话已在其他标签页打开。关闭或切换该页面的会话后重试。",
                action("重新打开", () => run(() => selectSession(id))));
            return;
        }
    }

    // 读取失败时重试一次，避免把短暂的存储故障判作记录损坏
    const loaded = await loadSession(id).catch(() => loadSession(id));
    session = loaded.session;
    rounds = loaded.rounds;
    sessionStorage.setItem(activeKey, id);
    damaged = rounds.includes(null) || session.lastRound !== rounds.length;
    // 仅在独占会话后自动恢复未完成的问题
    // 未持有锁时，其他标签页可能仍在等待回答
    if (session.pending && !damaged && releaseLock) {
        await recoverQuestion();
        report("上次请求中断，未保存回答。模型可能已计费，请确认后再发送。", true);
    }
    input.value = session.draft?.text ?? "";
    editing = !!session.draft?.editing && session.draft.revision === session.revision && !damaged;
    sessionPanel.open = !compact.matches;
    renderList(id);
    renderChat();
    sessionNotice();
}

async function deleteSession() {
    if (!confirm(`删除「${session.title || "新会话"}」及其全部记录和草稿？此操作无法撤销。`)) {
        return;
    }
    await removeSession(session);
    await selectSession(null);
}

async function deleteRound() {
    if (!confirm("删除最后一个问题、回答和相关工具记录？此操作无法撤销。")) {
        return;
    }
    await removeLastRound(session);
    await selectSession(session.id);
}

// 逐次排队写入输入框原文，保留空白和换行，清空输入框时一并移除草稿
function saveDraft() {
    const draft = input.value ? { text: input.value, editing, revision: session.revision } : null;
    draftWrite = updateInput(session, { draft }).catch(() => report("草稿保存失败，请检查浏览器存储空间。", true));
}

function setInput(text, edit = false) {
    input.value = text;
    editing = edit;
    saveDraft();
    sessionNotice();
    updateControls();
    input.focus();
    input.setSelectionRange(text.length, text.length);
}

// 未完成的编辑只在原轮次仍然存在时恢复为编辑模式
async function recoverQuestion() {
    const pending = session.pending;
    if (!session.draft?.text) {
        session = await updateInput(session, { draft: pending, pending: null });
    }
}

async function resolvePending(restore) {
    if (!confirm(restore ? "用上次未完成的问题替换当前草稿？" : "丢弃上次未完成的问题？")) {
        return;
    }
    const changes = restore ? { draft: session.pending, pending: null } : { pending: null };
    await updateInput(session, changes);
    await selectSession(session.id);
}

async function send() {
    const provider = saveSettings();
    if (!provider.endpoint || !provider.model || !provider.apiKey || !endpoint.validity.valid) {
        settings.open = true;
        report("请先填写接口地址、模型名称和 API Key。", true);
        settings.inert = false;
        [endpoint, model, key].find(field => !field.value.trim() || !field.validity.valid)?.focus();
        return;
    }
    if (session.lastRound && (session.endpoint !== provider.endpoint || session.model !== provider.model)) {
        showNotice("此会话绑定了其他接口或模型。请新建会话，或恢复原配置后继续。",
            action("恢复原配置", () => {
                endpoint.value = session.endpoint;
                model.value = session.model;
                saveSettings();
                sessionNotice();
            }));
        return;
    }

    const history = getHistory(editing ? rounds.slice(0, -1) : rounds);
    const pending = {
        id: newId(), text: input.value, editing, revision: session.revision,
        endpoint: provider.endpoint, model: provider.model
    };
    // 先保存待处理问题，成功后再清空输入框并发起请求
    session = await updateInput(session, { pending, draft: null });
    const round = { userText: pending.text, toolSteps: [] };
    controller = new AbortController();
    input.value = "";
    editing = false;
    if (compact.matches) {
        settings.open = false;
        sessionPanel.open = false;
    }
    showNotice();
    updateControls();
    if (!rounds.length || pending.editing) {
        chat.lastElementChild?.remove();
    }
    let preview = renderRound(round);
    chat.append(preview);
    chat.scrollTop = chat.scrollHeight;
    report("正在发送…");
    input.focus();
    if (compact.matches) {
        composer.scrollIntoView({ block: "nearest" });
    }

    let answered = false;
    try {
        await requestRound(root, provider, history, round, controller.signal, text => {
            if (text) {
                report(text);
            }
            const follow = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 64;
            const next = renderRound(round);
            preview.replaceWith(next);
            preview = next;
            if (follow) {
                chat.scrollTop = chat.scrollHeight;
            }
        });
        controller.signal.throwIfAborted();
        answered = true;
        controller = null;
        updateControls();
        await draftWrite;
        const saved = await saveRound(session, round);
        session = saved.session;
        rounds[saved.record.number - 1] = saved.record;
        sessions = [session, ...sessions.filter(item => item.id !== session.id)];
        renderList(session.id);
        renderChat();
        sessionNotice();
        report(pending.editing ? "已替换最后一轮。" : "回答已保存。");
    } catch (error) {
        const stopped = controller?.signal.aborted;
        controller = null;
        updateControls();
        await draftWrite;
        if (answered) {
            preview.replaceWith(renderRound(round));
            showNotice("回答未能保存，请在离开前复制内容。", action("重新加载", () => run(() => selectSession(session.id))));
            report(getErrorMessage(error, "请检查浏览器存储权限和剩余空间。"), true);
            return;
        }

        // 请求中断后保留原轮次，输入框已有新草稿时让用户决定恢复哪条问题
        if (!input.value) {
            input.value = pending.text;
            editing = pending.editing;
            session = await updateInput(session, { pending: null, draft: pending });
        }
        renderChat();
        sessionNotice();
        report(stopped ? "已停止，本轮未保存。" : getErrorMessage(error, "本轮未保存，请检查网络连接和模型配置。"), true);
    } finally {
        controller = null;
    }
}

for (const field of [endpoint, model, key]) {
    field.addEventListener("input", saveSettings);
}
remove.addEventListener("click", () => run(deleteSession));
create.addEventListener("click", () => run(() => newSession()));
root.querySelector("[data-agent-cancel-edit]").addEventListener("click", () => setInput(""));
input.addEventListener("input", () => {
    saveDraft();
    updateControls();
});
input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!submit.disabled) {
            composer.requestSubmit();
        }
    }
});
composer.addEventListener("submit", event => {
    event.preventDefault();
    if (!submit.disabled) {
        void run(send).then(() => {
            if (!settings.contains(document.activeElement)) {
                input.focus();
            }
        });
    }
});
stop.addEventListener("click", () => {
    controller?.abort();
    stop.disabled = true;
});

// 离开页面时释放会话，浏览器从往返缓存恢复后重新获取锁及最新记录
window.addEventListener("pagehide", () => {
    controller?.abort();
    releaseLock?.();
});
window.addEventListener("pageshow", event => {
    if (event.persisted) {
        location.reload();
    }
});
window.addEventListener("focus", async () => {
    if (busy || !storageReady) {
        return;
    }
    try {
        const latest = await listSessions();
        if (!busy) {
            sessions = latest;
            renderList(session?.id);
            updateControls();
        }
    } catch {
        report("无法刷新会话列表，请重新加载页面。", true);
    }
});

void run(async () => {
    // 独立展示跨标签页风险提示，切换会话或恢复草稿时保留提示
    if (!canLockSession) {
        root.querySelector("[data-agent-insecure]").hidden = window.isSecureContext;
        root.querySelector("[data-agent-lock-warning]").hidden = false;
    }
    readSettings();
    await openDatabase();
    storageReady = true;
    sessions = await listSessions();
    if (sessions.length) {
        await selectSession(sessionStorage.getItem(activeKey));
    } else {
        await newSession();
    }
});