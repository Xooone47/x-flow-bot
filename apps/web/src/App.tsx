import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Drawer, Input, Popover, Spin, type InputRef } from 'antd'
import {
  Activity,
  Flame,
  Bookmark,
  BookOpen,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  Globe2,
  Inbox,
  Link2,
  ListFilter,
  Menu,
  Plus,
  RefreshCw,
  Rss,
  Search,
  Settings2,
  X,
} from 'lucide-react'
import { load, connect, openTasks, select, show, useReader, type Action } from './store'
import { feedSummary, type Filters } from './reader'
import { Attribution, Controls, Labels, WebLink, Field } from './Common'
import { Capture } from './Capture'
import { Settings } from './Settings'
import { Online, Workspace } from './Research'
import { Tasks } from './Tasks'
import { hithinkChannels } from '@xflow/contracts'
import s from './App.module.less'

const states = [
  { id: undefined, name: '全部消息', Icon: Inbox },
  { id: 'priority', name: '本地重点', Icon: Flame },
  { id: 'favorite', name: '收藏', Icon: Bookmark },
] as const
const actions = { verify: '验证', expand: '拓展', research: '研究' }
function Navigation() {
  const { filters, topics, sources, status, tasks } = useReader()
  const [expanded, setExpanded] = useState(true)
  const flashes = sources?.items.filter((item) => item.type === 'hithink') ?? []
  const navigate = (next: Filters) => {
    show()
    void load(next)
  }
  return (
    <aside className={s.rail}>
      <div className={s.brand}>
        <svg viewBox="0 0 40 40" width="36" height="36" fill="none" aria-hidden>
          <rect x="1" y="1" width="38" height="38" rx="11" fill="#2758d8" />
          <path d="M8 27L21 10H28L15 27Z M19 30L28 18H34L25 30Z" fill="white" />
          <path d="M8 10H14L18 15L14 20Z" fill="#91c7ff" />
        </svg>
        X Flow
      </div>
      <nav>
        {states.map(({ id, name, Icon }) => (
          <button
            key={name}
            className={!tasks && filters.state === id ? s.current : ''}
            onClick={() => navigate(id ? { ...filters, state: id } : {})}
          >
            <Icon size={18} />
            {name}
          </button>
        ))}
        <button className={tasks ? s.current : ''} onClick={openTasks}>
          <Activity size={18} />
          任务中心
        </button>
        <div className={s.section}>
          关注主题
          <button title="主题管理" aria-label="主题管理" onClick={() => show('topics')}>
            <Settings2 size={16} />
          </button>
        </div>
        {topics?.items.map((t, index) => (
          <button
            className={!tasks && filters.topic === t.id ? s.current : ''}
            key={t.id}
            onClick={() => navigate({ ...filters, topic: filters.topic === t.id ? undefined : t.id })}
          >
            <i style={{ background: ['#5385ef', '#23ac96', '#ef9b49', '#9682ea'][index % 4] }} />
            {t.name}
          </button>
        ))}
        {!topics?.items.length && (
          <button onClick={() => show('topics')}>
            <Plus size={17} />
            添加主题
          </button>
        )}
        <div className={s.section}>
          消息源
          <button title="来源管理" aria-label="来源管理" onClick={() => show('sources')}>
            <Settings2 size={16} />
          </button>
        </div>
        {[
          { id: 'manual', name: '手动收录', error: '' },
          ...(sources?.items.filter((item) => item.type !== 'hithink') ?? []),
        ].map((source) => (
          <button
            key={source.id}
            className={!tasks && filters.sourceId === source.id ? s.current : ''}
            onClick={() =>
              navigate({
                ...filters,
                provider: undefined,
                sourceId: filters.sourceId === source.id ? undefined : source.id,
              })
            }
          >
            {source.id === 'manual' ? <Link2 size={17} /> : <Rss size={17} />}
            <span>{source.name}</span>
            {source.error && <i title={source.error} style={{ background: '#c04836' }} />}
          </button>
        ))}
        {flashes.length > 0 && (
          <>
            <div className={s.channelGroup}>
              <button
                className={!tasks && filters.provider ? s.current : ''}
                onClick={() =>
                  navigate({
                    ...filters,
                    sourceId: undefined,
                    provider: filters.provider ? undefined : 'hithink',
                  })
                }
              >
                <Rss size={17} />
                <span>同花顺快讯</span>
              </button>
              <button
                aria-label={expanded ? '收起同花顺' : '展开同花顺'}
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
            </div>
            {expanded && (
              <div className={s.channels}>
                {flashes
                  .filter((item) => item.enabled)
                  .map((item) => (
                    <button
                      key={item.id}
                      className={!tasks && filters.sourceId === item.id ? s.current : ''}
                      onClick={() =>
                        navigate({
                          ...filters,
                          provider: undefined,
                          sourceId: filters.sourceId === item.id ? undefined : item.id,
                        })
                      }
                    >
                      {hithinkChannels[item.channel!]}
                      {item.error && <i title={item.error} style={{ background: '#c04836' }} />}
                    </button>
                  ))}
              </div>
            )}
          </>
        )}
        <button onClick={() => show('newSource')}>
          <Plus size={17} />
          添加来源
        </button>
      </nav>
      <footer>
        <button onClick={() => show('tools')}>
          <Settings2 size={18} />
          设置
        </button>
        <small>
          <i style={{ background: status === 'connected' ? '#16a081' : '#d98135' }} />
          {status === 'connected' ? '本地后台运行中' : status === 'offline' ? '本地后台断开' : '正在连接'}
        </small>
      </footer>
    </aside>
  )
}

function Header() {
  const { filters, jobs } = useReader()
  const [query, setQuery] = useState(filters.q ?? '')
  const search = useRef<InputRef>(null)
  useEffect(() => setQuery(filters.q ?? ''), [filters])
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey) && !useReader.getState().panel) {
        e.preventDefault()
        search.current?.focus({ cursor: 'all' })
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [])
  const running = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length
  return (
    <header className={s.header}>
      <button aria-label="导航" className={s.mobile} onClick={() => show('menu')}>
        <Menu size={22} />
      </button>
      <Input
        ref={search}
        value={query}
        allowClear
        className={s.search}
        placeholder="本地搜索"
        aria-label="本地搜索"
        prefix={<Search size={17} />}
        suffix={<kbd>⌘ K</kbd>}
        onChange={(e) => {
          setQuery(e.target.value)
          if (!e.target.value && filters.q) void load({ ...filters, q: undefined })
        }}
        onPressEnter={(event) => {
          if (!event.nativeEvent.isComposing) void load({ ...filters, q: query.trim() })
        }}
      />
      <Button type="text" aria-label="联网搜索" onClick={() => show('online')} icon={<Globe2 size={17} />}>
        <span>联网搜索</span>
      </Button>
      <div className={s.grow} />
      <Button type="text" aria-label="任务中心" onClick={openTasks} icon={<Activity size={17} />}>
        <span>任务中心</span>
        {running > 0 && <b>{running}</b>}
      </Button>
      <Button type="primary" aria-label="添加链接" onClick={() => show('add')} icon={<Plus size={17} />}>
        <span>添加链接</span>
      </Button>
    </header>
  )
}

function DateFilters({ close }: { close: () => void }) {
  const filters = useReader((v) => v.filters)
  const [from, setFrom] = useState(filters.from)
  const [to, setTo] = useState(filters.to)
  return (
    <div className={s.stack}>
      <Field label="起始日期">
        <Input type="date" value={from ?? ''} max={to} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <Field label="结束日期">
        <Input type="date" value={to ?? ''} min={from} onChange={(e) => setTo(e.target.value)} />
      </Field>
      <Button
        type="primary"
        disabled={!!from && !!to && from > to}
        onClick={() => {
          void load({ ...filters, from, to })
          close()
        }}
      >
        应用筛选
      </Button>
    </div>
  )
}

function Welcome() {
  return (
    <section className={s.welcome}>
      <svg width="232" height="156" viewBox="0 0 232 156" fill="none" aria-hidden>
        <defs>
          <pattern id="dots" x="0" y="0" width="12" height="12" patternUnits="userSpaceOnUse">
            <circle cx="6" cy="6" r="1" fill="#a4b7e5" />
          </pattern>
        </defs>
        <ellipse cx="116" cy="80" rx="113" ry="66" fill="url(#dots)" opacity=".52" />
        <ellipse cx="116" cy="137" rx="76" ry="8" fill="#e8efff" />
        <path d="M51 99L68 61H164L181 99Z" fill="#bacfff" stroke="#668cea" strokeWidth="2" />
        <rect
          x="78"
          y="23"
          width="86"
          height="96"
          rx="7"
          transform="rotate(10 78 23)"
          fill="#dee9ff"
          stroke="#7598ed"
          strokeWidth="2"
        />
        <g transform="rotate(-8 116 87)" stroke="#497be8" strokeWidth="2">
          <rect x="75" y="38" width="86" height="78" rx="6" fill="#fff" />
          <path d="M92 58H140M92 69H129M92 80H114" strokeLinecap="round" strokeWidth="4" />
        </g>
        <path
          d="M51 98H89Q95 98 99 106Q102 112 109 112H123Q130 112 133 106Q137 98 143 98H181V126Q181 134 173 134H59Q51 134 51 126Z"
          fill="#3166e3"
        />
        <path
          d="M47 50V36M40 43H54M188 73V59M181 66H195M174 26L181 18"
          stroke="#6894f4"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
      <h2>收录第一条消息</h2>
      <p>
        订阅 RSS 或网站，持续接收更新。
        <br />
        也可以手动保存链接和摘录。
      </p>
      <div className={s.row}>
        <Button type="primary" icon={<Rss size={16} />} onClick={() => show('newSource')}>
          添加来源
        </Button>
        <Button icon={<Link2 size={16} />} onClick={() => show('add')}>
          手动收录
        </Button>
      </div>
    </section>
  )
}
function Timeline() {
  const { filters, feed, selection, loading, failure, status, sources, topics, jobs } = useReader()
  const [dates, setDates] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.scrollTo(0, 0)
  }, [filters])
  const chips = [
    ['q', filters.q],
    ['provider', filters.provider && '同花顺快讯'],
    ['topic', topics?.items.find((t) => t.id === filters.topic)?.name || filters.topic],
    [
      'sourceId',
      filters.sourceId === 'manual'
        ? '手动收录'
        : sources?.items.find((t) => t.id === filters.sourceId)?.name || filters.sourceId,
    ],
    ['from', filters.from && filters.from + ' 起'],
    ['to', filters.to && '至 ' + filters.to],
  ] as const
  const filtered = chips.some(([, v]) => !!v) || !!filters.state
  const warnings = [
    sources?.error,
    topics?.error,
    ...(sources?.items.map((source) => source.error && source.name + ' · ' + source.error) ?? []),
  ].filter(Boolean)
  return (
    <main className={s.main}>
      <div className={s.head}>
        <div className={s.row}>
          <h1>{states.find((v) => v.id === filters.state)?.name}</h1>
          <div className={s.grow} />
          <Popover
            trigger="click"
            open={dates}
            onOpenChange={setDates}
            destroyOnHidden
            content={<DateFilters close={() => setDates(false)} />}
          >
            <Button type="text" icon={<ListFilter size={16} />}>
              日期
            </Button>
          </Popover>
          <Button
            type="text"
            aria-label="刷新列表"
            title="刷新列表"
            icon={<RefreshCw size={16} />}
            loading={loading && !!feed}
            onClick={() => load({ ...filters })}
          />
        </div>
        {filters.state === 'priority' && (
          <small>
            根据同花顺快讯标题中的政策、业绩和重大事件关键词筛选。仅供选题参考，非官方评级。
          </small>
        )}
        {filtered && (
          <div className={s.wrap}>
            {chips.map(
              ([key, value]) =>
                value && (
                  <button key={key} onClick={() => load({ ...filters, [key]: undefined })}>
                    {value}
                    <X size={13} />
                  </button>
                ),
            )}
            <Button size="small" type="link" onClick={() => load({})}>
              清空筛选
            </Button>
          </div>
        )}
        {status === 'offline' ? (
          <Alert
            type="error"
            showIcon
            message="本地后台已断开，正在尝试重新连接"
            action={
              <Button size="small" onClick={() => window.location.reload()}>
                重新连接
              </Button>
            }
          />
        ) : failure ? (
          <Alert type="error" message={failure} action={<Button onClick={() => load()}>重试</Button>} />
        ) : warnings.length > 0 ? (
          <Alert
            type="warning"
            message={warnings[0]}
            action={
              <Button type="link" size="small" onClick={() => show(topics?.error ? 'topics' : 'sources')}>
                查看设置
              </Button>
            }
          />
        ) : null}
      </div>
      <div ref={list} className={s.list} data-testid="timeline">
        {!!feed?.newCount && (
          <div className={s.new}>
            <Button icon={<ChevronUp size={16} />} onClick={() => load({ ...filters })}>
              {feed.newCount} 条新消息
            </Button>
          </div>
        )}
        {!feed && loading && status !== 'offline' && <Spin className={s.center} />}
        {feed &&
          !feed.items.length &&
          !loading &&
          !failure &&
          status === 'connected' &&
          (filtered || sources?.items.length ? (
            <div className={s.center}>
              <Inbox size={32} />
              <h3>{filtered ? '没有匹配的消息' : '尚未采集到消息'}</h3>
              <Button onClick={() => (filtered ? load({}) : show('sources'))}>
                {filtered ? '清空筛选条件' : '查看来源'}
              </Button>
            </div>
          ) : (
            <Welcome />
          ))}
        {feed?.items.map((item) => (
          <article
            key={item.id}
            className={selection?.id === item.id ? `${s.card} ${s.selected}` : s.card}
          >
            <Attribution item={item} />
            <button className={s.open} aria-label={item.title} onClick={() => select(item)}>
              <strong>{item.title}</strong>
              {item.content && item.content !== item.title && (
                <span className={s.excerpt}>{feedSummary(item)}</span>
              )}
            </button>
            <Labels item={item} />
            <div className={s.actions}>
              <WebLink url={item.url} />
              {(item.hasResearch || jobs.some((j) => j.messageId === item.id && j.artifactId)) && (
                <BookOpen size={15} aria-label="已有研究" />
              )}
              {(Object.keys(actions) as Action[]).map((key) => (
                <button key={key} onClick={() => select(item, key)}>
                  {actions[key]}
                </button>
              ))}
              <div className={s.grow} />
              <Controls item={item} />
            </div>
          </article>
        ))}
        {feed?.next && (
          <Button block loading={loading} onClick={() => load(filters, true)}>
            加载更多
          </Button>
        )}
      </div>
    </main>
  )
}

export function App() {
  const { panel, selection, tasks } = useReader()
  useEffect(connect, [])
  return (
    <div className={s.shell}>
      <div className={s.desktop}>
        <Navigation />
      </div>
      <div className={s.body}>
        {tasks ? (
          <Tasks />
        ) : (
          <>
            <Header />
            <div className={s.columns}>
              <Timeline />
              {selection && <Workspace key={selection.id} item={selection} />}
            </div>
          </>
        )}
      </div>
      <Drawer
        width={245}
        styles={{ body: { padding: 0 } }}
        placement="left"
        open={panel === 'menu'}
        onClose={() => show()}
        closable={false}
      >
        <Navigation />
      </Drawer>
      <Capture />
      <Online />
      <Settings />
    </div>
  )
}
