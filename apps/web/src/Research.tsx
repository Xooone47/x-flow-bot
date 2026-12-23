import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Drawer, Input, Radio, Select, Spin, Tag, message } from 'antd'
import { ArrowLeft, BookOpen, Globe2 } from 'lucide-react'
import type { Entry, Job, Message } from '@xflow/contracts'
import { api, useAction, useResource } from './api'
import { Attribution, Controls, EntryView, ErrorNote, Labels, WebLink } from './Common'
import { formatTime, jobPayload, relatedJobs } from './reader'
import { Report } from './Report'
import { closeDetail, refreshJobs, select, show, useReader, type Action } from './store'
import s from './App.module.less'

const names = { verify: '验证', expand: '拓展', research: '研究', search: '联网搜索' }
const descriptions = { verify: '核实消息真伪', expand: '挖掘写作角度', research: '解答具体问题' }
const statuses = {
  queued: '排队中',
  running: '运行中',
  success: '已完成',
  cancelled: '已取消',
  interrupted: '已中断',
  failed: '失败',
}
function Duration({ job }: { job: Job }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (job.status !== 'running') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [job.status])
  if (!job.startedAt) return null
  const end = job.finishedAt ? Date.parse(job.finishedAt) : now
  return <> · {Math.max(0, Math.floor((end - Date.parse(job.startedAt)) / 1000))} 秒</>
}

function JobView({
  job,
  onFollow,
  revision,
}: {
  job: Job
  onFollow?: (id: string) => void
  revision?: number
}) {
  const { busy, error, run } = useAction()
  const [read, setRead] = useState(false)
  const result = job.result
  const running = job.status === 'queued' || job.status === 'running'
  const command = () =>
    run(async () => {
      if (running) await api.cancel(job.id)
      else await api.start(jobPayload(job))
      await refreshJobs()
    })
  return (
    <section className={s.box}>
      <div className={s.row}>
        <b>{names[job.action]}</b>
        <Tag color={running ? 'processing' : job.status === 'success' ? 'green' : 'default'}>
          {statuses[job.status]}
        </Tag>
        <small>{formatTime(job.createdAt)}</small>
      </div>
      {job.question && <b>{job.question}</b>}
      <small>
        Codex · {job.online ? '允许联网' : '仅所选材料'}
        <Duration job={job} />
        {job.revision && ' · 材料 v' + job.revision}
      </small>
      {job.step && job.status !== 'success' && <small>{job.step}</small>}
      {job.usage && (
        <small>
          {Object.entries(job.usage)
            .map(([name, value]) => name + ' ' + value)
            .join(' · ')}
        </small>
      )}
      {revision && job.revision !== revision && (
        <Alert type="warning" message="原消息已更新，此结果使用旧版材料" />
      )}
      {job.original && (
        <details>
          <summary>原始材料 · {job.original.title}</summary>
          <div className={s.text}>{job.original.excerpt}</div>
          <small>
            发布 {formatTime(job.original.publishedAt)} · 采集 {formatTime(job.original.capturedAt)}
          </small>
          <WebLink url={job.original.url} />
        </details>
      )}
      <ErrorNote error={job.error} />
      {result && (
        <>
          {result.warning && <Alert type="warning" showIcon message={result.warning} />}
          {!result.claims && <div className={s.text}>{result.summary}</div>}
          {result.claims?.map((claim, index) => (
            <section className={s.quote} key={index}>
              <b>
                {claim.verdict} · {claim.text}
              </b>
              <div>{claim.reason}</div>
              {claim.references.map((url) => (
                <WebLink key={url} url={url}>
                  {result.sources.find((e) => e.url === url)?.title ?? url}
                </WebLink>
              ))}
            </section>
          ))}
          {result.angles?.map((angle, i) => (
            <section className={s.quote} key={i}>
              {angle}
            </section>
          ))}
          {result.entries?.map((entry, i) => (
            <EntryView key={i} entry={entry} save />
          ))}
          {!result.entries &&
            result.sources.map((e, i) => (
              <section className={s.quote} key={i}>
                <WebLink url={e.url}>
                  {i + 1}. {e.title}
                </WebLink>
                <div>{e.excerpt}</div>
                <small>
                  {e.type} · 发布 {formatTime(e.publishedAt)} · 查阅 {formatTime(e.checkedAt)}
                </small>
              </section>
            ))}
        </>
      )}
      {job.artifactId && read && <Report id={job.artifactId} onFollow={onFollow} />}
      <ErrorNote error={error} />
      <div className={s.wrap}>
        {job.artifactId && (
          <Button size="small" icon={<BookOpen size={14} />} onClick={() => setRead(!read)}>
            {read ? '收起报告' : '查看报告'}
          </Button>
        )}
        {job.artifactId && onFollow && !read && (
          <Button size="small" onClick={() => onFollow(job.artifactId!)}>
            追问
          </Button>
        )}
        {job.messageId && !onFollow && (
          <Button size="small" onClick={() => run(async () => select(await api.detail(job.messageId!)))}>
            打开消息
          </Button>
        )}
        <Button loading={busy} size="small" onClick={command}>
          {running ? '取消任务' : job.status === 'success' ? '重新生成' : '重试'}
        </Button>
      </div>
    </section>
  )
}

export function Tasks() {
  const jobs = useReader((v) => v.jobs)
  return (
    <Drawer open title="任务中心" width={540} onClose={() => show()}>
      <div className={s.stack}>
        <small>关闭页面后任务会在本地后台继续。重试与重新生成会重新调用模型。</small>
        {!jobs.length && <p>暂无任务</p>}
        {jobs.map((job) => (
          <JobView job={job} key={job.id} />
        ))}
      </div>
    </Drawer>
  )
}

export function Workspace({ item }: { item: Message }) {
  const article = useAction()
  const { action, jobs, panel } = useReader()
  const related = relatedJobs(jobs, item.id)
  const [question, setQuestion] = useState('')
  const [online, setOnline] = useState(true)
  const [materials, setMaterials] = useState<string[]>([])
  const [parent, setParent] = useState<{ id: string; question?: string; createdAt: string }>()
  const { busy, error, run } = useAction()
  const settings = useResource(api.settings, panel)
  const actionForm = useRef<HTMLDivElement>(null)
  function choose(action: Action) {
    setParent(undefined)
    useReader.setState({ action })
  }
  useEffect(() => {
    if (action) actionForm.current?.scrollIntoView({ block: 'nearest' })
  }, [action])
  const submit = () =>
    run(async () => {
      const job = await api.start({
        action: action!,
        messageId: item.id,
        revision: item.revision,
        question: question.trim() || undefined,
        materialIds: materials,
        parentId: parent?.id,
        online,
      })
      message.success(job.status === 'success' ? '已找到历史成果' : '已提交，可在任务中心查看')
      await refreshJobs()
    })
  const options = related
    .filter((job) => job.result && job.status === 'success')
    .flatMap((job) => [
      {
        label:
          names[job.action] + ' · ' + formatTime(job.createdAt) + ' · 材料 v' + job.revision + ' · 完整成果',
        value: job.id,
      },
      ...job.result!.sources.map((source, i) => ({
        label: '仅证据 ' + (i + 1) + ' · ' + source.title,
        value: job.id + ':' + i,
      })),
    ])
  return (
    <aside className={s.detail}>
      <div className={s.detailTop}>
        <Button type="text" icon={<ArrowLeft size={17} />} onClick={closeDetail}>
          返回列表
        </Button>
        <Controls item={item} />
      </div>
      <div className={s.stack}>
        <Attribution item={item} />
        <h2>{item.title}</h2>
        <div className={s.row}>
          <small>
            {{ full: '正文', summary: '摘要', excerpt: '用户摘录' }[item.kind ?? 'excerpt']} · 修订 v
            {item.revision}
          </small>
          <WebLink url={item.url} />
          {item.metadata?.provider === 'hithink' && item.kind !== 'full' && (
            <Button
              size="small"
              loading={article.busy}
              onClick={() =>
                article.run(async () => {
                  const updated = await api.hithinkDetail(item.id)
                  useReader.setState(({ selection, feed }) => ({
                    selection: selection?.id === item.id ? updated : selection,
                    feed: feed && { ...feed, items: feed.items.map((m) => (m.id === item.id ? updated : m)) },
                  }))
                })
              }
            >
              读取全文 · 1 次请求
            </Button>
          )}
          {typeof item.metadata?.source === 'string' && <small>来源 · {item.metadata.source}</small>}
        </div>
        <ErrorNote error={article.error} />
        <div className={s.text}>{item.content}</div>
        <Labels item={item} />
        <div className={s.form} ref={actionForm}>
          <h3>研究工作台</h3>
          <div className={s.row}>
            {(['verify', 'expand', 'research'] as const).map((key) => (
              <div className={s.researchOption} key={key}>
                <Button
                  block
                  aria-describedby={`hint-${key}`}
                  type={action === key ? 'primary' : 'default'}
                  onClick={() => choose(key)}
                >
                  {names[key]}
                </Button>
                <small id={`hint-${key}`}>{descriptions[key]}</small>
              </div>
            ))}
          </div>
          {action && (
            <>
              {parent && (
                <Alert
                  type="info"
                  message={'追问报告 · ' + formatTime(parent.createdAt) + ' ' + (parent.question ?? '')}
                  closable
                  onClose={() => setParent(undefined)}
                />
              )}
              <Input.TextArea
                aria-label="研究问题"
                value={question}
                rows={3}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={action === 'research' ? '输入研究问题或追问' : '补充希望关注的问题（可选）'}
              />
              {options.length > 0 && (
                <Select
                  aria-label="选择材料"
                  mode="multiple"
                  optionFilterProp="label"
                  value={materials}
                  options={options}
                  placeholder="选择前序成果或具体证据（可选）"
                  onChange={setMaterials}
                />
              )}
              <Checkbox checked={online} onChange={(e) => setOnline(e.target.checked)}>
                允许联网检索外部资料
              </Checkbox>
              <small>Codex 将收到当前消息、问题和所选材料，可能消耗订阅额度或 Credits。</small>
              <ErrorNote error={error || settings.error || settings.data?.paused} />
              {settings.data && !settings.data.enabled ? (
                <Button onClick={() => show('tools')}>AI 已关闭，前往设置</Button>
              ) : (
                <Button
                  type="primary"
                  loading={busy}
                  disabled={
                    !settings.data ||
                    !!settings.data.paused ||
                    ((action === 'research' || !!parent) && !question.trim())
                  }
                  onClick={submit}
                >
                  开始{names[action]}
                </Button>
              )}
            </>
          )}
        </div>
        {related.length > 0 && <h3>任务与历史版本</h3>}
        {related.map((job) => (
          <JobView
            job={job}
            key={job.id}
            revision={item.revision}
            onFollow={(id) => {
              choose('research')
              setParent({ id, question: job.question, createdAt: job.createdAt })
              setQuestion('')
              setMaterials([])
              actionForm.current?.scrollIntoView()
            }}
          />
        ))}
      </div>
    </aside>
  )
}

function OnlinePanel() {
  const { panel, jobs } = useReader()
  const tools = useResource(api.tools, panel)
  const settings = useResource(api.settings, panel)
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState<string>()
  const [result, setResult] = useState<{ label: string; items?: Entry[]; id?: string }>()
  const { busy, error, run } = useAction()
  const data = tools.data
  const available = {
    web: !!data?.web,
    github: !!data?.github,
    codex: data?.auth === 'chatgpt' && data.codex && !!settings.data?.enabled && !settings.data.paused,
  }
  const submit = () =>
    run(async () => {
      if (!channel || !query.trim() || !available[channel as keyof typeof available]) return
      setResult(undefined)
      const response = await api.search(query.trim(), channel)
      const label = channel + ' · ' + query
      if ('items' in response) setResult({ label, items: response.items })
      else {
        setResult({ label, id: response.job.id })
        await refreshJobs()
      }
    })
  const task = jobs.find((job) => job.id === result?.id)
  return (
    <div className={s.stack}>
      <small>请选择渠道。仅在点击搜索后向所选渠道发送关键词，搜索结果需要自行核实。</small>
      <Radio.Group value={channel} onChange={(e) => setChannel(e.target.value)}>
        <Radio value="web" disabled={!available.web}>
          网页
        </Radio>
        <Radio value="github" disabled={!available.github}>
          GitHub
        </Radio>
        <Radio value="codex" disabled={!available.codex}>
          Codex（消耗额度）
        </Radio>
      </Radio.Group>
      {!data && !tools.error && <Spin />}
      {data && !Object.values(available).some(Boolean) && (
        <Alert type="warning" message="暂无可用渠道，请检查工具和 AI 设置，或手动添加链接。" />
      )}
      <div className={s.row}>
        <Input
          aria-label="联网关键词"
          placeholder="搜索公开资料"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onPressEnter={submit}
        />
        <Button
          type="primary"
          disabled={!query.trim() || !channel || !available[channel as keyof typeof available]}
          loading={busy}
          onClick={submit}
          icon={<Globe2 size={15} />}
        >
          搜索
        </Button>
      </div>
      <ErrorNote error={error || tools.error || settings.error} />
      <div className={s.row}>
        <Button onClick={() => show('add')}>添加链接</Button>
        <Button type="link" onClick={() => show('tools')}>
          工具设置
        </Button>
      </div>
      {result && <b>{result.label}</b>}
      {result?.items?.length === 0 && <p>没有找到可用结果</p>}
      {result?.items?.map((entry, index) => (
        <EntryView entry={entry} key={index} save />
      ))}
      {task && <JobView job={task} />}
    </div>
  )
}
export function Online() {
  const open = useReader((v) => v.panel === 'online')
  return (
    <Drawer open={open} title="联网搜索" width={520} onClose={() => show()}>
      <OnlinePanel />
    </Drawer>
  )
}
