import { useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Spin,
  Switch,
  message,
} from 'antd'
import { ArrowLeft, Plus, RefreshCw } from 'lucide-react'
import type {
  Config,
  Entry,
  Settings as Preferences,
  Source,
  SourceStatus,
  SourcesConfig,
  Tools,
  Topic,
} from '@xflow/contracts'
import { api, useAction, useResource } from './api'
import { EntryView, ErrorNote, Field } from './Common'
import { formatTime, splitTerms } from './reader'
import { load, show, useReader } from './store'
import { Report } from './Report'
import s from './App.module.less'

const sourceTypes = { rss: 'RSS / Atom', html: '固定网站', hithink: '同花顺快讯' }
const channels = {
  '21103': 'A 股',
  '34843': '公告',
  '33775': '期货',
  '21111': '异动',
  '21105': '港股',
  '21107': '美股',
}
const selectors = { item: '列表项', title: '标题', link: '链接', time: '日期', content: '正文' }
const options = (data: Record<string, string>) =>
  Object.entries(data).map(([value, label]) => ({ value, label }))
function emptySource(type: Source['type'] = 'rss'): Source {
  return {
    id: crypto.randomUUID(),
    type,
    name: '',
    enabled: false,
    interval: type === 'html' ? 60 : type === 'hithink' ? 10 : 30,
    ...(type === 'hithink' ? { channel: '21103', confirmed: false } : { url: '' }),
    ...(type === 'html' ? { selectors: { item: '', title: '', link: '' } } : {}),
  }
}
function sourceConfig({
  id,
  type,
  name,
  url,
  interval,
  enabled,
  selectors,
  channel,
  confirmed,
}: Source): Source {
  return { id, type, name, url, interval, enabled, selectors, channel, confirmed }
}
function SourceForm({ initial, revision, back }: { initial?: Source; revision: string; back: () => void }) {
  const [source, setSource] = useState(() => (initial ? sourceConfig(initial) : emptySource()))
  const [base] = useState(revision)
  const [sample, setSample] = useState<Entry[]>()
  const { busy, error, run } = useAction()
  const change = (patch: Partial<Source>) => {
    setSource({ ...source, ...patch })
    if ('url' in patch || 'channel' in patch || 'selectors' in patch) setSample(undefined)
  }
  const save = (enabled: boolean) =>
    run(async () => {
      const sources = await api.saveSource({ ...source, enabled }, base)
      useReader.setState({ sources })
      back()
      message.success('消息源已保存')
      if (initial?.name !== source.name) void load()
    })
  const preview = () =>
    run(async () => {
      setSample(undefined)
      const result = await api.sample({ ...source, enabled: false })
      setSample(result.items)
    })
  return (
    <div className={s.stack}>
      <div className={s.row}>
        <Button type="text" icon={<ArrowLeft size={16} />} aria-label="返回来源列表" onClick={back} />
        <h3>{initial ? '编辑来源' : '添加来源'}</h3>
      </div>
      <Field label="来源类型">
        <Select
          disabled={!!initial}
          options={options(sourceTypes)}
          value={source.type}
          onChange={(type) => {
            setSample(undefined)
            setSource({ ...emptySource(type), name: source.name })
          }}
        />
      </Field>
      <Field label="来源名称">
        <Input aria-label="来源名称" value={source.name} onChange={(e) => change({ name: e.target.value })} />
      </Field>
      {source.type === 'hithink' ? (
        <>
          <Field label="快讯栏目">
            <Select
              options={options(channels)}
              value={source.channel}
              onChange={(channel) => change({ channel })}
            />
          </Field>
          <small>后台从项目 .env 读取 HITHINK_FINANCE_API_KEY。试读、刷新和读取全文共用每日预算。</small>
          <Checkbox checked={source.confirmed} onChange={(e) => change({ confirmed: e.target.checked })}>
            允许按所设频率定时采集，实际额度以同花顺账户为准
          </Checkbox>
        </>
      ) : (
        <Field label="来源地址">
          <Input
            aria-label="来源地址"
            placeholder="https://"
            value={source.url}
            onChange={(e) => change({ url: e.target.value.trim() })}
          />
        </Field>
      )}
      {source.selectors && (
        <>
          <small>输入 CSS 选择器。标题、链接、日期和正文相对列表项提取。</small>
          {(Object.keys(selectors) as (keyof typeof selectors)[]).map((key) => (
            <Field key={key} label={selectors[key]}>
              <Input
                value={source.selectors?.[key]}
                placeholder={key === 'time' || key === 'content' ? '可选' : '必填'}
                onChange={(e) =>
                  change({ selectors: { ...source.selectors!, [key]: e.target.value || undefined } })
                }
              />
            </Field>
          ))}
        </>
      )}
      <Field label="采集间隔（分钟）">
        <InputNumber
          min={1}
          precision={0}
          value={source.interval}
          onChange={(v) => v && change({ interval: v })}
        />
      </Field>
      <ErrorNote error={error} />
      <div className={s.wrap}>
        <Button disabled={busy} onClick={preview}>
          试读
        </Button>
        <Button disabled={busy} onClick={() => save(false)}>
          保存并停用
        </Button>
        <Button
          type="primary"
          disabled={busy || (!initial && !sample?.length) || (source.type === 'hithink' && !source.confirmed)}
          onClick={() => save(true)}
        >
          保存并启用
        </Button>
        {busy && <Spin />}
      </div>
      {sample ? (
        <>
          <b>试读结果 · {sample.length} 条</b>
          {sample.map((entry, i) => (
            <EntryView key={i} entry={entry} />
          ))}
        </>
      ) : (
        <small>新增或修改地址及提取规则后，请先试读再启用。</small>
      )}
    </div>
  )
}

function Sources({ config }: { config: SourcesConfig }) {
  const ths = config.items.filter((item) => item.type === 'hithink')
  const planned = ths
    .filter((item) => item.enabled && item.confirmed)
    .reduce((sum, item) => sum + Math.ceil(1440 / item.interval), 0)
  const quota = config.hithink
  const [edit, setEdit] = useState<SourceStatus | 'new' | undefined>(() =>
    useReader.getState().panel === 'newSource' ? 'new' : undefined,
  )
  const { busy, error, run } = useAction()
  if (edit)
    return (
      <SourceForm
        initial={edit === 'new' ? undefined : edit}
        revision={config.revision}
        back={() => {
          setEdit(undefined)
          show('sources')
        }}
      />
    )
  return (
    <div className={s.stack}>
      <div className={s.row}>
        <h3>消息源</h3>
        <div className={s.grow} />
        <Button type="primary" icon={<Plus size={16} />} onClick={() => setEdit('new')}>
          添加来源
        </Button>
      </div>
      <ErrorNote error={config.error || error} />
      {ths.length > 0 && quota && (
        <section className={s.box}>
          <b>
            同花顺 · 今日已请求 {quota.used} / {quota.limit} 次
          </b>
          <small>
            按当前间隔，全天定时约 {planned}{' '}
            次。试读、手动刷新、失败请求和首次读取全文也计入。北京时间零点重置本地计数，账户剩余额度请查看同花顺管理页。
          </small>
          {planned >= quota.limit && (
            <Alert type="warning" message="定时请求可能用完本地预算，建议延长采集间隔。" />
          )}
          {quota.blockedUntil && (
            <Alert
              type="warning"
              message={
                (quota.daily ? '已达到日限' : '请求过快') + '，各栏目暂停至 ' + formatTime(quota.blockedUntil)
              }
            />
          )}
        </section>
      )}
      <small>关闭网页后，本地后台会继续采集已启用的来源。删除来源会保留历史消息。</small>
      {config.items.map((src) => (
        <section className={s.box} key={src.id}>
          <div className={s.row}>
            <b>{src.name}</b>
            <small>
              {sourceTypes[src.type]} · {src.interval} 分钟
            </small>
            <div className={s.grow} />
            <Switch
              aria-label={'启停 ' + src.name}
              disabled={busy || (!src.enabled && src.type === 'hithink' && !src.confirmed)}
              checked={src.enabled}
              onChange={(enabled) =>
                run(async () => {
                  useReader.setState({
                    sources: await api.saveSource({ ...sourceConfig(src), enabled }, config.revision),
                  })
                })
              }
            />
          </div>
          {src.type === 'hithink' && (
            <small>
              {src.configured ? '已配置' : '未配置凭据'} · {src.confirmed ? '允许定时采集' : '仅手动试读'}
            </small>
          )}
          <small>
            上次成功 {formatTime(src.lastSuccess)} · 新增 {src.added ?? 0} 条
          </small>
          <small>下次采集 {src.enabled ? formatTime(src.nextRun) : '已停用'}</small>
          <ErrorNote error={src.error} />
          {src.gap && <Alert type="warning" message={src.gap} />}
          <div className={s.row}>
            <Button
              disabled={busy}
              size="small"
              icon={<RefreshCw size={13} />}
              onClick={() =>
                run(async () => {
                  const result = await api.refresh(src.id)
                  message.success('新增 ' + result.added + ' 条消息')
                  useReader.setState({ sources: await api.sources() })
                })
              }
            >
              刷新
            </Button>
            <Button size="small" onClick={() => setEdit(src)}>
              编辑
            </Button>
            <Popconfirm
              title="删除此来源并保留历史消息？"
              onConfirm={() =>
                run(async () => {
                  useReader.setState({ sources: await api.removeSource(src.id, config.revision) })
                })
              }
            >
              <Button danger size="small">
                删除
              </Button>
            </Popconfirm>
          </div>
        </section>
      ))}
    </div>
  )
}

function Topics({ config }: { config: Config<Topic> }) {
  const [base] = useState(config.revision)
  const [topics, setTopics] = useState(() =>
    config.items.map((t) => ({ ...t, words: t.keywords.join('，') })),
  )
  const { busy, error, run } = useAction()
  function update(i: number, field: 'name' | 'words', value: string) {
    setTopics(topics.map((t, index) => (index === i ? { ...t, [field]: value } : t)))
  }
  return (
    <div className={s.stack}>
      <h3>关注主题</h3>
      <small>关键词用逗号或换行分隔。任一词命中即可匹配，保存后对历史消息生效。</small>
      {topics.map((topic, i) => (
        <section key={topic.id} className={s.box}>
          <div className={s.row}>
            <Input
              aria-label="主题名称"
              value={topic.name}
              placeholder="主题名称"
              onChange={(e) => update(i, 'name', e.target.value)}
            />
            <Button danger type="text" onClick={() => setTopics(topics.filter((t) => t !== topic))}>
              移除
            </Button>
          </div>
          <Input.TextArea
            aria-label="关键词"
            value={topic.words}
            onChange={(e) => update(i, 'words', e.target.value)}
            placeholder="关键词"
          />
        </section>
      ))}
      <ErrorNote error={config.error || error} />
      <div className={s.row}>
        <Button
          onClick={() =>
            setTopics([...topics, { id: crypto.randomUUID(), name: '', words: '', keywords: [] }])
          }
        >
          添加主题
        </Button>
        <Button
          type="primary"
          loading={busy}
          onClick={() =>
            run(async () => {
              const items = topics.map(({ id, name, words }) => ({
                id,
                name: name.trim(),
                keywords: splitTerms(words),
              }))
              useReader.setState({ topics: await api.saveTopics({ revision: base, items }) })
              message.success('主题已保存')
              show()
              await load({ ...useReader.getState().filters, topic: undefined })
            })
          }
        >
          保存主题
        </Button>
      </div>
    </div>
  )
}

function ToolSettings({ config, tools }: { config: Preferences; tools: Tools }) {
  const [prefs, set] = useState(config)
  const { busy, error, run } = useAction()
  const allowed = tools.codex && tools.auth === 'chatgpt'
  return (
    <div className={s.stack}>
      <h3>工具与调用限制</h3>
      <section className={s.box}>
        <b>Codex CLI · {tools.codex ? '已安装' : '后台未找到'}</b>
        <small>
          {allowed ? 'ChatGPT 已登录' : '未确认 ChatGPT 登录'} ·{' '}
          {prefs.enabled && allowed && !prefs.paused ? '允许调用' : '调用已关闭'} · 今日执行 {prefs.used} 次
        </small>
        {!allowed && (
          <small>
            {tools.codex
              ? '请在终端运行 codex login，选择 ChatGPT 登录后重新打开此面板。'
              : '请检查 Codex CLI 安装位置，或用 XFLOW_CODEX 指定可执行文件的绝对路径后重启后台。'}
          </small>
        )}
        <ErrorNote error={prefs.paused} />
        <small>
          网页搜索 {tools.web ? '可用' : '不可用'} · GitHub {tools.github ? '可用' : '不可用'}
        </small>
      </section>
      <Field label="每日 AI 任务上限">
        <InputNumber
          aria-label="每日 AI 任务上限"
          max={1000}
          min={1}
          precision={0}
          value={prefs.dailyLimit}
          onChange={(v) => v && set({ ...prefs, dailyLimit: v })}
        />
      </Field>
      <Alert
        type="warning"
        message="调用可能产生费用"
        description="任务会向模型发送当前消息、问题和所选材料。联网检索还会把查询发给外部渠道。订阅额度用尽后可能扣除 Credits，自动充值取决于账户设置。任务数量无法换算余额。"
      />
      <Checkbox
        checked={prefs.accepted}
        onChange={(e) =>
          set({ ...prefs, accepted: e.target.checked, enabled: e.target.checked && prefs.enabled })
        }
      >
        我了解并接受上述数据发送范围与扣费风险
      </Checkbox>
      <div className={s.row}>
        <Switch
          aria-label="启用 AI"
          checked={prefs.enabled}
          disabled={!prefs.enabled && (!allowed || !prefs.accepted)}
          onChange={(enabled) => set({ ...prefs, enabled })}
        />
        启用 AI
      </div>
      <ErrorNote error={error} />
      <Button
        type="primary"
        loading={busy}
        onClick={() =>
          run(async () => {
            const { enabled, accepted, dailyLimit } = prefs
            set(await api.saveSettings({ enabled, accepted, dailyLimit }))
            message.success('设置已保存')
          })
        }
      >
        保存设置
      </Button>
      <b>本地数据目录</b>
      <code>{config.dataDir}</code>
    </div>
  )
}
function ToolsPanel() {
  const prefs = useResource(api.settings)
  const tools = useResource(api.tools)
  if (prefs.error || tools.error) return <ErrorNote error={prefs.error || tools.error} />
  return prefs.data && tools.data ? <ToolSettings config={prefs.data} tools={tools.data} /> : <Spin />
}
function Ignored() {
  const [cursor, setCursor] = useState('')
  const page = useResource(() => api.feed('state=ignored&cursor=' + encodeURIComponent(cursor)), cursor)
  const { busy, error, run } = useAction()
  return (
    <div className={s.stack}>
      <h3>已忽略的消息</h3>
      <ErrorNote error={error || page.error} />
      {page.data?.items.length === 0 && <small>没有忽略的消息</small>}
      {page.data?.items.map((item) => (
        <div className={s.row} key={item.id}>
          <div className={s.grow}>{item.title}</div>
          <Button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api.state(item.id, { ignored: false })
                page.reload()
                await load()
              })
            }
          >
            恢复
          </Button>
        </div>
      ))}
      <div className={s.wrap}>
        {cursor && <Button onClick={() => setCursor('')}>返回首页</Button>}
        {page.data?.next && <Button onClick={() => setCursor(page.data!.next!)}>下一页</Button>}
      </div>
    </div>
  )
}
function Recovery() {
  const files = useResource(api.artifacts)
  const { busy, error, run } = useAction()
  const [chosen, setChosen] = useState('')
  return (
    <div className={s.stack}>
      <h3>报告与恢复</h3>
      <small>将移走的报告放回本地 research 目录，重新扫描即可恢复关联。不会启动 AI 任务。</small>
      <Button
        loading={busy}
        onClick={() =>
          run(async () => {
            await api.reconcile()
            files.reload()
            message.success('已扫描报告目录')
          })
        }
      >
        重新关联报告
      </Button>
      <ErrorNote error={error || files.error} />
      {files.data?.items.map((item) => (
        <section className={s.box} key={item.id}>
          <b>
            报告 v{item.version} · {formatTime(item.createdAt)}
          </b>
          <small>{item.path}</small>
          {item.missing ? (
            <ErrorNote error="文件缺失" />
          ) : (
            <Button onClick={() => setChosen(chosen === item.id ? '' : item.id)}>
              {chosen === item.id ? '收起' : '查看报告'}
            </Button>
          )}
          {chosen === item.id && <Report id={item.id} onSave={files.reload} />}
        </section>
      ))}
    </div>
  )
}
const tabs = {
  sources: '消息源',
  topics: '主题',
  tools: '工具与 AI',
  ignored: '已忽略',
  recovery: '报告恢复',
}
export function Settings() {
  const { panel, sources, topics } = useReader()
  const current = panel === 'newSource' ? 'sources' : panel
  if (!current || !(current in tabs)) return null
  return (
    <Drawer open width={530} title="设置" onClose={() => show()}>
      <div className={s.stack}>
        <div className={s.wrap}>
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
            <Button
              key={key}
              type={key === current ? 'primary' : 'text'}
              size="small"
              onClick={() => show(key)}
            >
              {tabs[key]}
            </Button>
          ))}
        </div>
        {current === 'sources' && (sources ? <Sources config={sources} /> : <Spin />)}
        {current === 'topics' && (topics ? <Topics config={topics} /> : <Spin />)}
        {current === 'tools' && <ToolsPanel />}
        {current === 'ignored' && <Ignored />}
        {current === 'recovery' && <Recovery />}
      </div>
    </Drawer>
  )
}
