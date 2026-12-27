/**
 * dsh-gemini-api — browser half: the plugin's DSH-native settings page.
 *
 * Registered into the Plugins page's settings section (`settings.section` via
 * `ctx.configForms.whileServed(['gemini-api'])`) so it exists only while the
 * Host serves the `gemini-api` profile-entry settings namespace: that happens
 * when this bundle is installed as a profile-level plugin row (plugin index /
 * `dsh plugin add`). Preset-scoped mounts (the NixKits / lampkeeper overlay
 * route) keep their own row config and show no page — installing the same
 * package twice never turns an inherited preset row into an editable one.
 *
 * The page stages edits and writes them in one `configForms.mutate` call
 * (revision-fenced); the API key is a write-only credential control over
 * `remote.credentials.set` / `unset` for the configured `apiKeyEnv` reference
 * (the key never rides a config form and never comes back from the Host).
 *
 * Format: the client module system's lazy-CJS factory format (one script,
 * `window.__ModuleLoader__.load({ id, factory })`). React and the UI
 * primitives come from the browser's shared module table.
 */
window.__ModuleLoader__.load({
  id: '@kihara777/dsh-gemini-api',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    let primitives = null;
    try { primitives = require('@deepseek-ai/dsh-client-ui-primitives'); } catch { /* baseline table always carries it */ }
    const Button = primitives && primitives.Button;

    /** Locale namespace owned by this plugin (same convention as official plugins). */
    const NS = '@kihara777/dsh-gemini-api';
    /** Profile entry id of the bundle row (`cordis.patch.yml`) — the settings namespace key. */
    const NAMESPACE = 'gemini-api';

    const zh = {
      title: 'Gemini 多模态',
      desc: '配置 Gemini API 密钥、模型与端点。保存后立即生效，无需重启插件。',
      connection: '连接与凭据',
      modelsHeading: '模型',
      apiKey: 'Google API 密钥',
      apiKeyHint: '保存到 DSH 凭据（引用名 {ref}）；留空不改动已存密钥。',
      apiKeyConfigured: '已配置密钥（{ref}）',
      apiKeyMissing: '尚未配置密钥（{ref}）',
      apiKeyLoading: '正在读取凭据状态…',
      apiKeyError: '无法读取凭据状态',
      apiKeyPlaceholder: '粘贴新的 API 密钥…',
      apiKeyClear: '清除已存密钥',
      apiKeyCleared: '已清除密钥',
      keyFailed: '密钥写入失败：{message}',
      credRef: '凭据引用名',
      credRefHint: 'DSH 凭据存储里的引用名，默认 GOOGLE_API_KEY。',
      apiBase: 'API 基础地址',
      apiBaseHint: '默认 https://generativelanguage.googleapis.com。',
      provider: '子代理模型提供方',
      providerHint: 'gemini_delegate 使用的 DSH llm-pi-ai 提供方 id，默认 google。',
      defaultModel: '默认模型',
      defaultModelHint: '默认分析与委派使用的模型；留空跟随部署默认。',
      analyzeModel: '分析模型',
      analyzeModelHint: 'gemini_analyze 未指定模型时使用。',
      delegateModel: '委派子代理模型',
      delegateModelHint: 'gemini_delegate 启动的子代理使用。',
      imageModel: '图像生成模型',
      videoModel: '视频生成模型',
      musicModel: '音乐生成模型',
      outputDir: '生成产物目录',
      outputDirHint: '会话工作目录下的默认产物目录。',
      inherited: '跟随默认',
      reset: '恢复默认',
      save: '保存',
      saving: '保存中…',
      saved: '已保存',
      saveFailed: '保存失败：Host 拒绝了这次修改（可能值不合法，或配置已被其他页面改动）。',
      readOnly: '当前配置为只读（Host 不接受写入）。',
      loading: '加载配置…',
      unavailable: 'Host 没有提供 gemini-api 的配置表单。',
      clean: '没有未保存的修改',
      dirty: '有未保存的修改',
    };
    const en = {
      title: 'Gemini multimodal',
      desc: 'Configure the Gemini API key, models and endpoint. Saved changes apply to the next call without restarting the plugin.',
      connection: 'Connection and credentials',
      modelsHeading: 'Models',
      apiKey: 'Google API key',
      apiKeyHint: 'Stored in DSH credentials under {ref}; leave blank to keep the stored key.',
      apiKeyConfigured: 'Key configured ({ref})',
      apiKeyMissing: 'No key configured ({ref})',
      apiKeyLoading: 'Reading credential state…',
      apiKeyError: 'Could not read credential state',
      apiKeyPlaceholder: 'Paste a new API key…',
      apiKeyClear: 'Clear stored key',
      apiKeyCleared: 'Key cleared',
      keyFailed: 'Saving the key failed: {message}',
      credRef: 'Credential reference',
      credRefHint: 'Reference name in the DSH credential store; defaults to GOOGLE_API_KEY.',
      apiBase: 'API base URL',
      apiBaseHint: 'Defaults to https://generativelanguage.googleapis.com.',
      provider: 'Subagent provider',
      providerHint: 'DSH llm-pi-ai provider id used by gemini_delegate; defaults to google.',
      defaultModel: 'Default model',
      defaultModelHint: 'Model used for analysis and delegation by default; leave empty to follow the deployment default.',
      analyzeModel: 'Analysis model',
      analyzeModelHint: 'Used by gemini_analyze when no model is named.',
      delegateModel: 'Delegate subagent model',
      delegateModelHint: 'Used by the subagent started by gemini_delegate.',
      imageModel: 'Image model',
      videoModel: 'Video model',
      musicModel: 'Music model',
      outputDir: 'Output directory',
      outputDirHint: 'Default output directory under the session working directory.',
      inherited: 'Follow default',
      reset: 'Reset to default',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved',
      saveFailed: 'Save failed: the Host refused the change (invalid value, or the configuration changed elsewhere).',
      readOnly: 'This configuration is read-only (the Host does not accept writes).',
      loading: 'Loading configuration…',
      unavailable: 'The Host does not serve a gemini-api configuration form.',
      clean: 'No unsaved changes',
      dirty: 'Unsaved changes',
    };
    const ja = {
      title: 'Gemini マルチモーダル',
      desc: 'Gemini API キー・モデル・エンドポイントを設定します。保存した変更はプラグインを再起動せずに次の呼び出しから反映されます。',
      connection: '接続と認証情報',
      modelsHeading: 'モデル',
      apiKey: 'Google API キー',
      apiKeyHint: 'DSH の認証情報（参照名 {ref}）に保存されます。空欄なら保存済みのキーを変えません。',
      apiKeyConfigured: 'キー設定済み（{ref}）',
      apiKeyMissing: 'キー未設定（{ref}）',
      apiKeyLoading: '認証情報の状態を読み取り中…',
      apiKeyError: '認証情報の状態を読み取れません',
      apiKeyPlaceholder: '新しい API キーを貼り付け…',
      apiKeyClear: '保存済みキーを削除',
      apiKeyCleared: 'キーを削除しました',
      keyFailed: 'キーの保存に失敗：{message}',
      credRef: '認証情報の参照名',
      credRefHint: 'DSH 認証情報ストアの参照名。既定は GOOGLE_API_KEY。',
      apiBase: 'API ベース URL',
      apiBaseHint: '既定は https://generativelanguage.googleapis.com。',
      provider: 'サブエージェント提供元',
      providerHint: 'gemini_delegate が使う DSH llm-pi-ai の提供元 id。既定は google。',
      defaultModel: '既定モデル',
      defaultModelHint: '分析と委任の既定モデル。空欄なら配備の既定に従います。',
      analyzeModel: '分析モデル',
      analyzeModelHint: 'gemini_analyze でモデルを指定しないときに使用。',
      delegateModel: '委任サブエージェントのモデル',
      delegateModelHint: 'gemini_delegate が起動するサブエージェントが使用。',
      imageModel: '画像生成モデル',
      videoModel: '動画生成モデル',
      musicModel: '音楽生成モデル',
      outputDir: '出力ディレクトリ',
      outputDirHint: 'セッションの作業ディレクトリからの既定の出力先。',
      inherited: '既定に従う',
      reset: '既定に戻す',
      save: '保存',
      saving: '保存中…',
      saved: '保存しました',
      saveFailed: '保存に失敗：ホストが変更を拒否しました（値が不正か、他の画面で設定が変更された可能性）。',
      readOnly: 'この設定は読み取り専用です（ホストが書き込みを受け付けません）。',
      loading: '設定を読み込み中…',
      unavailable: 'ホストは gemini-api の設定フォームを提供していません。',
      clean: '未保存の変更なし',
      dirty: '未保存の変更あり',
    };

    let translate = null;
    function tr(key, params) {
      let text = null;
      try { if (typeof translate === 'function') text = translate(key, params); } catch { /* fall back to the zh table */ }
      if (typeof text !== 'string' || text === key || text === '') text = zh[key] ?? key;
      if (!params) return text;
      return text.replace(/\{(\w+)\}/g, (m, name) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m));
    }

    const TEXT_MODELS = ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-4-carbon'];
    const IMAGE_MODELS = ['gemini-nano-banana-3'];
    const VIDEO_MODELS = ['gemini-omni-1.2-flash'];
    const MUSIC_MODELS = ['lyria-4'];

    /** Options that pin a default even though the schema leaves them unset. */
    const FALLBACKS = {
      'models.analyze': value => (typeof value.defaultModel === 'string' && value.defaultModel !== '' ? value.defaultModel : 'gemini-4-neon'),
      'models.delegate': value => (typeof value.defaultModel === 'string' && value.defaultModel !== '' ? value.defaultModel : 'gemini-4-neon'),
      'models.image': () => 'gemini-nano-banana-3',
      'models.video': () => 'gemini-omni-1.2-flash',
      'models.music': () => 'lyria-4',
    };

    const FIELDS = [
      { path: 'apiKeyEnv', label: 'credRef', hint: 'credRefHint' },
      { path: 'apiBase', label: 'apiBase', hint: 'apiBaseHint' },
      { path: 'provider', label: 'provider', hint: 'providerHint' },
      { path: 'defaultModel', label: 'defaultModel', hint: 'defaultModelHint', choices: TEXT_MODELS },
      { path: 'models.analyze', label: 'analyzeModel', hint: 'analyzeModelHint', choices: TEXT_MODELS, fallback: 'models.analyze' },
      { path: 'models.delegate', label: 'delegateModel', hint: 'delegateModelHint', choices: TEXT_MODELS, fallback: 'models.delegate' },
      { path: 'models.image', label: 'imageModel', choices: IMAGE_MODELS, fallback: 'models.image' },
      { path: 'models.video', label: 'videoModel', choices: VIDEO_MODELS, fallback: 'models.video' },
      { path: 'models.music', label: 'musicModel', choices: MUSIC_MODELS, fallback: 'models.music' },
      { path: 'outputDir', label: 'outputDir', hint: 'outputDirHint' },
    ];

    function getPath(object, path) {
      let current = object;
      for (const part of path.split('.')) {
        if (current === null || typeof current !== 'object') return undefined;
        current = current[part];
      }
      return current;
    }

    function hasPath(object, path) {
      let current = object;
      for (const part of path.split('.')) {
        if (current === null || typeof current !== 'object' || !Object.prototype.hasOwnProperty.call(current, part)) return false;
        current = current[part];
      }
      return true;
    }

    function effectiveValue(snapshot, field) {
      const value = snapshot.value && typeof snapshot.value === 'object' ? snapshot.value : {};
      const raw = getPath(value, field.path);
      if (raw !== undefined && raw !== '') return raw;
      if (field.fallback && FALLBACKS[field.fallback]) return FALLBACKS[field.fallback](value);
      return '';
    }

    const S = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '620px', color: 'var(--dsw-alias-label-primary)' },
      title: { margin: 0, fontSize: '16px', fontWeight: 600 },
      desc: { margin: 0, fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' },
      section: { display: 'flex', flexDirection: 'column', gap: '12px' },
      heading: { margin: 0, fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
      field: { display: 'flex', flexDirection: 'column', gap: '4px' },
      labelRow: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' },
      label: { fontSize: '13px', color: 'var(--dsw-alias-label-primary)' },
      hint: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
      input: {
        boxSizing: 'border-box', width: '100%', padding: '7px 10px', fontSize: '13px', lineHeight: '20px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm)',
      },
      linkButton: {
        border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontSize: '12px',
        color: 'var(--dsw-alias-state-business-primary)', textDecoration: 'underline',
      },
      footer: { display: 'flex', alignItems: 'center', gap: '10px' },
      status: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
      error: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' },
      ok: { fontSize: '12px', color: 'var(--dsw-alias-state-success-primary)' },
    };

    function ConfigInput(props) {
      const { field, value, overridden, disabled, onChange, onReset } = props;
      const id = 'gemini-api-' + field.path.replace(/\./g, '-');
      const choices = field.choices ? field.choices.slice() : null;
      if (choices && typeof value === 'string' && value !== '' && !choices.includes(value)) choices.unshift(value);
      return h('div', { style: S.field },
        h('div', { style: S.labelRow },
          h('label', { htmlFor: id, style: S.label }, tr(field.label)),
          overridden
            ? h('button', { type: 'button', style: S.linkButton, disabled, onClick: onReset }, tr('reset'))
            : null,
        ),
        choices
          ? h('select', {
            id, style: S.input, value: typeof value === 'string' ? value : '', disabled,
            onChange: event => onChange(event.target.value),
          },
          h('option', { value: '' }, tr('inherited')),
          choices.map(choice => h('option', { key: choice, value: choice }, choice)))
          : h('input', {
            id, style: S.input, type: 'text', value: typeof value === 'string' ? value : '', disabled,
            onChange: event => onChange(event.target.value),
          }),
        field.hint ? h('p', { style: S.hint }, tr(field.hint)) : null,
      );
    }

    function GeminiSettingsPage(props) {
      const { form, credentials } = props;
      const snapshot = React.useSyncExternalStore(
        callback => form.subscribe(callback),
        () => form.getSnapshot(),
        () => form.getSnapshot(),
      );
      const [draft, setDraft] = React.useState({});
      const [keyDraft, setKeyDraft] = React.useState('');
      const [cred, setCred] = React.useState({ status: 'loading', configured: false, writable: true });
      const [busy, setBusy] = React.useState(false);
      const [notice, setNotice] = React.useState(null);
      const [credTick, setCredTick] = React.useState(0);

      const value = snapshot.value && typeof snapshot.value === 'object' ? snapshot.value : {};
      const effectiveRef = (() => {
        const stagedRef = typeof draft.apiKeyEnv === 'string' ? draft.apiKeyEnv.trim() : '';
        if (stagedRef !== '') return stagedRef;
        const current = typeof value.apiKeyEnv === 'string' ? value.apiKeyEnv.trim() : '';
        return current !== '' ? current : 'GOOGLE_API_KEY';
      })();

      React.useEffect(() => {
        let live = true;
        setCred(previous => ({ ...previous, status: 'loading' }));
        Promise.resolve()
          .then(() => credentials.describe([effectiveRef]))
          .then(response => {
            if (!live) return;
            const info = response && response.ok && response.value ? response.value[effectiveRef] : undefined;
            if (response && response.ok) {
              setCred({ status: 'ready', configured: !!(info && info.configured), writable: info ? info.writable !== false : true });
            } else {
              setCred({ status: 'error', configured: false, writable: false });
            }
          })
          .catch(() => { if (live) setCred({ status: 'error', configured: false, writable: false }); });
        return () => { live = false; };
      }, [effectiveRef, credTick, credentials]);

      const writable = snapshot.writable !== false && snapshot.status === 'ready';
      const disabled = !writable || busy;

      const stagedOf = field => {
        const currentEffective = effectiveValue(snapshot, field);
        if (Object.prototype.hasOwnProperty.call(draft, field.path)) {
          const raw = draft[field.path];
          // A select can only hold one of its choices; texts compare as strings.
          return { text: raw, overridden: hasPath(snapshot.user, field.path) || raw !== String(currentEffective ?? '') };
        }
        return { text: String(currentEffective ?? ''), overridden: hasPath(snapshot.user, field.path) || false };
      };

      const pendingOps = () => {
        const ops = [];
        for (const field of FIELDS) {
          if (!Object.prototype.hasOwnProperty.call(draft, field.path)) continue;
          const raw = draft[field.path];
          const currentEffective = String(effectiveValue(snapshot, field) ?? '');
          if (raw === currentEffective) continue;
          const parts = field.path.split('.');
          if (raw === '') ops.push({ op: 'unset', path: parts });
          else ops.push({ op: 'set', path: parts, value: raw });
        }
        return ops;
      };

      const ops = snapshot.status === 'ready' ? pendingOps() : [];
      const dirty = ops.length > 0 || keyDraft.trim() !== '';

      const setField = (path, text) => {
        setNotice(null);
        setDraft(previous => ({ ...previous, [path]: text }));
      };
      const resetField = path => {
        setNotice(null);
        setDraft(previous => ({ ...previous, [path]: '' }));
      };

      const onSave = async () => {
        if (busy) return;
        setBusy(true);
        setNotice(null);
        let ok = true;
        let message = null;
        const planned = pendingOps();
        if (planned.length > 0) {
          try {
            ok = await form.mutate(planned, snapshot.revision);
          } catch (error) {
            ok = false;
            message = error && error.message ? String(error.message) : null;
          }
          if (!ok) message = message || tr('saveFailed');
        }
        if (ok && keyDraft.trim() !== '') {
          try {
            const response = await credentials.set(effectiveRef, keyDraft.trim());
            if (response && response.ok === false) {
              ok = false;
              message = tr('keyFailed', { message: (response.error && response.error.message) || 'refused' });
            } else {
              setKeyDraft('');
            }
          } catch (error) {
            ok = false;
            message = tr('keyFailed', { message: error && error.message ? error.message : String(error) });
          }
        }
        if (ok) {
          setDraft({});
          setNotice({ kind: 'ok', text: tr(planned.length > 0 || keyDraft.trim() !== '' ? 'saved' : 'clean') });
        } else {
          setNotice({ kind: 'error', text: message || tr('saveFailed') });
        }
        setCredTick(tick => tick + 1);
        setBusy(false);
      };

      const onClearKey = async () => {
        if (busy) return;
        setBusy(true);
        setNotice(null);
        try {
          const response = await credentials.unset(effectiveRef);
          if (response && response.ok === false) {
            setNotice({ kind: 'error', text: tr('keyFailed', { message: (response.error && response.error.message) || 'refused' }) });
          } else {
            setKeyDraft('');
            setNotice({ kind: 'ok', text: tr('apiKeyCleared') });
          }
        } catch (error) {
          setNotice({ kind: 'error', text: tr('keyFailed', { message: error && error.message ? error.message : String(error) }) });
        }
        setCredTick(tick => tick + 1);
        setBusy(false);
      };

      if (snapshot.status === 'loading') {
        return h('div', { style: S.wrap }, h('p', { style: S.desc }, tr('loading')));
      }
      if (snapshot.status === 'unavailable') {
        return h('div', { style: S.wrap }, h('p', { style: S.desc }, tr('unavailable')));
      }

      const credLine = cred.status === 'loading'
        ? tr('apiKeyLoading')
        : cred.status === 'error'
          ? tr('apiKeyError')
          : cred.configured
            ? tr('apiKeyConfigured', { ref: effectiveRef })
            : tr('apiKeyMissing', { ref: effectiveRef });

      const page = h('div', { style: S.wrap, 'data-gemini-settings': '' },
        h('h2', { style: S.title }, tr('title')),
        h('p', { style: S.desc }, tr('desc')),
        writable ? null : h('p', { style: S.hint }, tr('readOnly')),

        h('section', { style: S.section },
          h('h3', { style: S.heading }, tr('connection')),
          h('div', { style: S.field },
            h('label', { htmlFor: 'gemini-api-key', style: S.label }, tr('apiKey')),
            h('input', {
              id: 'gemini-api-key', style: S.input, type: 'password', autoComplete: 'new-password',
              placeholder: tr('apiKeyPlaceholder'), value: keyDraft, disabled,
              onChange: event => { setNotice(null); setKeyDraft(event.target.value); },
            }),
            h('p', { style: S.hint }, tr('apiKeyHint', { ref: effectiveRef })),
            h('div', { style: S.labelRow },
              h('span', { style: cred.status === 'error' ? S.error : S.hint }, credLine),
              cred.status === 'ready' && cred.configured && cred.writable && writable
                ? h('button', { type: 'button', style: S.linkButton, disabled: busy, onClick: onClearKey }, tr('apiKeyClear'))
                : null,
            ),
          ),
          ...FIELDS.map(field => {
            const staged = stagedOf(field);
            return h(ConfigInput, {
              key: field.path, field, value: staged.text, overridden: staged.overridden,
              disabled, onChange: text => setField(field.path, text), onReset: () => resetField(field.path),
            });
          }),
        ),

        h('div', { style: S.footer },
          Button
            ? h(Button, { variant: 'primary', disabled: disabled || !dirty, onClick: onSave }, busy ? tr('saving') : tr('save'))
            : h('button', { type: 'button', onClick: onSave, disabled: disabled || !dirty, style: S.input }, busy ? tr('saving') : tr('save')),
          h('span', { style: notice ? (notice.kind === 'error' ? S.error : S.ok) : S.status },
            notice ? notice.text : dirty ? tr('dirty') : tr('clean')),
        ),
      );
      return props.close ? page : page;
    }

    const inject = ['slots', 'locale', 'configForms', 'remote', 'remote.credentials'];

    function apply(ctx) {
      translate = ctx.locale.bind(NS);
      ctx.effect(() => ctx.locale.register(NS, { zh, en, ja }), 'gemini-api: dictionaries');
      const form = ctx.configForms.get(NAMESPACE);
      const credentials = ctx.remote.credentials;
      ctx.effect(() => ctx.configForms.whileServed([NAMESPACE], () =>
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'gemini-api',
          order: 60,
          label: () => tr('title'),
          locale: NS,
          inject: () => ({ form, credentials }),
        }, GeminiSettingsPage)),
      ), 'gemini-api: settings page');
    }

    return { inject, apply };
  },
});
