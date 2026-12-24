import { Fragment, useState, useMemo } from 'react'
import { Alert, Button, Checkbox, InputNumber, Popconfirm, Progress, Select, Switch, message } from 'antd'
import { RefreshCw } from 'lucide-react'
import {
  hithinkChannels,
  type SourcesConfig,
  type HithinkDraft,
  type SourceStatus,
  type Entry,
} from '@xflow/contracts'
import { api, useAction, useResource } from './api'
import { ErrorNote } from './Common'
import { formatTime } from './reader'
import { useReader, load } from './store'
import s from './App.module.less'

const main = ['21103', '21105', '21107', '21111']
const extra = Object.keys(hithinkChannels).filter((id) => !main.includes(id))
type Filter = HithinkDraft['filter']

function FlashFilter({
  filter,
  change,
  version,
}: {
  filter: Filter
  change: (value: Filter) => void
  version: string
}) {
  const { data, error } = useResource(api.recentFlashes, version)
  const [preview, setPreview] = useState(false)
  const tags = filter.excludedTags
  const options = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of data ?? [])
      for (const tag of new Set(item.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    return Array.from(counts, ([value, count]) => ({
      value,
      count,
      label: value + ' · ' + count,
    })).sort((a, b) => b.count - a.count)
  }, [data])
  const matches = data?.filter((item) => item.tags.some((tag) => tags.includes(tag)))
  const update = (excludedTags: string[]) => change({ ...filter, excludedTags })
  return (
    <>
      <div className={s.row + ' ' + s.flashSection}>
        <b className={s.grow}>屏蔽消息标签</b>
        <Switch
          aria-label="屏蔽消息标签"
          checked={filter.enabled}
          onChange={(enabled) => change({ ...filter, enabled })}
        />
      </div>
      {filter.enabled && (
        <>
          <Select
            mode="tags"
            aria-label="屏蔽标签"
            placeholder="搜索或输入要屏蔽的标签"
            maxCount={100}
            options={options}
            value={tags}
            onChange={update}
            loading={!data && !error}
            optionLabelProp="value"
          />
          <div className={s.wrap}>
            {options.slice(0, 8).map(({ value }) => {
              const active = tags.includes(value)
              return (
                <Button
                  key={value}
                  size="small"
                  aria-label={'屏蔽' + value}
                  aria-pressed={active}
                  type={active ? 'primary' : 'default'}
                  onClick={() => update(active ? tags.filter((tag) => tag !== value) : [...tags, value])}
                >
                  {value}
                </Button>
              )
            })}
          </div>
          <small>
            所有栏目共用。选中「公告」会隐藏各栏目中带此标签的快讯，收藏页仍可查看。屏蔽不减少采集请求。
          </small>
          <ErrorNote error={error} />
          {matches && (
            <div className={s.row}>
              <small className={s.grow}>最近 3 天可过滤 {matches.length} 条</small>
              <Button
                type="link"
                size="small"
                disabled={!matches.length}
                onClick={() => setPreview(!preview)}
              >
                {preview ? '收起预览' : '查看预览'}
              </Button>
            </div>
          )}
          {preview && !!matches?.length && (
            <div className={s.flashPreview}>
              {matches.map((item, i) => (
                <p key={i}>
                  {item.title}
                  <br />
                  <small>
                    {formatTime(item.sortTime)} · {item.tags.filter((tag) => tags.includes(tag)).join('、')}
                  </small>
                </p>
              ))}
            </div>
          )}
        </>
      )}
    </>
  )
}

function FlashStatus({ items, enabled }: { items: SourceStatus[]; enabled: boolean }) {
  const { busy, error, run } = useAction()
  const refresh = (rows: SourceStatus[]) =>
    run(async () => {
      const results = await Promise.allSettled(rows.map((item) => api.refresh(item.id)))
      useReader.setState({ sources: await api.sources() })
      const failed = results.find((result) => result.status === 'rejected')
      if (failed) throw failed.reason
      message.success('刷新完成')
    })
  const active = items.filter((item) => item.enabled)
  return (
    <>
      <div className={s.row + ' ' + s.flashSection}>
        <b className={s.grow}>采集状态</b>
        <Button
          size="small"
          icon={<RefreshCw size={13} />}
          disabled={busy || !enabled || !active.length}
          onClick={() => refresh(active)}
        >
          全部刷新
        </Button>
      </div>
      <div className={s.flashRow}>
        {['栏目', '上次成功', '新增', '下次采集'].map((name) => (
          <small key={name}>{name}</small>
        ))}
      </div>
      {items.map((item) => {
        const name = hithinkChannels[item.channel!]
        return (
          <Fragment key={item.id}>
            <div className={s.flashRow}>
              <span>{name}</span>
              <span title={formatTime(item.lastSuccess)}>{formatTime(item.lastSuccess).slice(-5)}</span>
              <span>{item.added ? '+' + item.added : 0}</span>
              <span title={formatTime(item.nextRun)}>
                {!item.enabled ? '未订阅' : !enabled ? '已暂停' : formatTime(item.nextRun).slice(-5)}
              </span>
              <Button
                type="text"
                size="small"
                aria-label={'刷新' + name}
                icon={<RefreshCw size={14} />}
                disabled={busy || !item.configured}
                onClick={() => refresh([item])}
              />
            </div>
            {item.configured && <ErrorNote error={item.error} />}
            {item.gap && <Alert type="warning" message={item.gap} />}
          </Fragment>
        )
      })}
      <ErrorNote error={error} />
    </>
  )
}

export function HithinkSettings({ config, back }: { config: SourcesConfig; back?: () => void }) {
  const items = config.items.filter((item) => item.type === 'hithink')
  const subscribed = items.filter((item) => item.enabled)
  const quota = config.hithink
  const saved: HithinkDraft = {
    enabled: config.group?.enabled ?? !!subscribed.length,
    interval: items[0]?.interval ?? 10,
    channels: items.length ? subscribed.map((item) => item.channel!) : main,
    confirmed: !!subscribed.length && subscribed.every((item) => item.confirmed),
    filter: config.group?.filter ?? { enabled: false, excludedTags: [] },
  }
  const [edits, setEdits] = useState<{ base: string; value: HithinkDraft }>()
  const draft = edits?.value ?? saved
  const version = JSON.stringify(saved)
  const conflict = !!edits && edits.base !== version
  const [samples, setSamples] = useState<Record<string, Entry[]>>({})
  const { busy, error, run } = useAction()
  const change = (patch: Partial<HithinkDraft>) =>
    setEdits({ base: edits?.base ?? version, value: { ...draft, ...patch } })
  const { enabled, channels, interval, confirmed } = draft
  const planned = enabled ? channels.length * Math.ceil(1440 / interval) : 0
  const pending = channels.filter(
    (id) => !samples[id] && !items.some((item) => item.channel === id && item.previewed),
  )
  const preview = () =>
    run(async () => {
      for (const channel of pending) {
        const result = await api.sample({
          id: items.find((item) => item.channel === channel)?.id ?? 'preview',
          name: '同花顺 · ' + hithinkChannels[channel],
          type: 'hithink',
          enabled: false,
          interval,
          channel,
        })
        setSamples((prev) => ({ ...prev, [channel]: result.items }))
      }
    })
  const save = (remove = false) =>
    run(async () => {
      const sources = remove
        ? await api.removeGroup(config.revision)
        : await api.saveGroup(draft, config.revision)
      setEdits(undefined)
      setSamples({})
      useReader.setState({ sources })
      const { filters } = useReader.getState()
      const lost = items.some(
        (item) =>
          item.id === filters.sourceId && !sources.items.some((row) => row.id === item.id && row.enabled),
      )
      if (lost || (remove && filters.provider))
        void load({ ...filters, sourceId: undefined, provider: undefined })
      else void load()
      back?.()
      message.success(remove ? '已删除同花顺来源' : '同花顺设置已保存')
    })
  const choices = (ids: string[]) =>
    ids.map((id) => (
      <Checkbox key={id} value={id}>
        {hithinkChannels[id]}
      </Checkbox>
    ))
  return (
    <section className={s.box}>
      <div className={s.row}>
        <h3 className={s.grow}>同花顺快讯</h3>
        <small>{enabled ? '已选 ' + channels.length + ' 个栏目' : '定时采集已关闭'}</small>
        <Switch aria-label="同花顺定时采集" checked={enabled} onChange={(enabled) => change({ enabled })} />
      </div>
      <div>
        <div className={s.row}>
          <span className={s.grow}>今日请求</span>
          <b>
            {quota.used} / {quota.limit}
          </b>
        </div>
        <Progress percent={Math.min(100, (quota.used / quota.limit) * 100)} showInfo={false} size="small" />
        <small>预计全天定时请求 {planned} 次。试读、刷新和读取全文共用额度，北京时间零点重置。</small>
      </div>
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
      <div className={s.row + ' ' + s.flashSection}>
        <b className={s.grow}>采集间隔</b>
        <InputNumber
          aria-label="统一采集间隔"
          min={1}
          max={525600}
          precision={0}
          value={interval}
          onChange={(v) => v && change({ interval: v })}
        />
        分钟
      </div>
      <div className={s.row}>
        <b className={s.grow}>采集栏目</b>
        <Button type="link" size="small" onClick={() => change({ channels: Object.keys(hithinkChannels) })}>
          全选
        </Button>
        <Button
          type="link"
          size="small"
          onClick={() =>
            change({
              channels: Object.keys(hithinkChannels).filter((id) => !channels.includes(id)),
            })
          }
        >
          反选
        </Button>
      </div>
      <Checkbox.Group className={s.wrap} value={channels} onChange={(channels) => change({ channels })}>
        {choices(main)}
        <details open={channels.some((id) => extra.includes(id))}>
          <summary>更多栏目</summary>
          {choices(extra)}
        </details>
      </Checkbox.Group>
      <small>每个勾选的栏目单独请求。即使不采集「公告」栏目，A 股等栏目也可能包含公告。</small>
      {(!items.length || !items[0].configured) && (
        <small>后台从项目 .env 读取 HITHINK_FINANCE_API_KEY，启用前请配置凭据。</small>
      )}
      {!!pending.length && (
        <Button size="small" disabled={busy} onClick={preview}>
          试读待验证栏目（{pending.length} 个）
        </Button>
      )}
      {Object.entries(samples).map(([id, entries]) => (
        <details key={id}>
          <summary>
            {hithinkChannels[id]} · 试读 {entries.length} 条
          </summary>
          {entries.map((entry, i) => (
            <p key={i}>{entry.title}</p>
          ))}
        </details>
      ))}
      {enabled && (
        <Checkbox checked={confirmed} onChange={(e) => change({ confirmed: e.target.checked })}>
          允许按所设频率定时采集，实际额度以同花顺账户为准
        </Checkbox>
      )}
      {enabled && !channels.length && <small>请选择至少一个栏目，或关闭定时采集。</small>}
      <FlashFilter
        filter={draft.filter}
        change={(filter) => change({ filter })}
        version={items.map((item) => item.lastSuccess).join()}
      />
      {!!items.length && <FlashStatus items={items} enabled={config.group?.enabled ?? true} />}
      {conflict && (
        <Alert
          type="warning"
          message="同花顺设置已在其他窗口修改，当前草稿尚未保存。"
          action={
            <Button size="small" onClick={() => setEdits(undefined)}>
              放弃草稿并载入
            </Button>
          }
        />
      )}
      <ErrorNote error={error} />
      <div className={s.row + ' ' + s.flashSection}>
        {!!items.length && (
          <Popconfirm title="删除全部同花顺栏目和过滤设置？历史消息将保留。" onConfirm={() => save(true)}>
            <Button danger type="text" disabled={busy || conflict}>
              删除来源
            </Button>
          </Popconfirm>
        )}
        <div className={s.grow} />
        <Button
          type="primary"
          loading={busy}
          disabled={
            conflict ||
            (!items.length && !channels.length) ||
            (enabled && (!confirmed || !!pending.length || !channels.length))
          }
          onClick={() => save()}
        >
          保存设置
        </Button>
      </div>
    </section>
  )
}
