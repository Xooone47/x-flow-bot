import { test, expect } from '@playwright/test'
test('统一设置、过滤预览和同花顺分组导航', async ({ page }) => {
  await page.route('**/api/sources/hithink/recent', (route) =>
    route.fulfill({
      json: [
        {
          title: '公司公告',
          tags: ['公告', '财经'],
          sortTime: new Date().toISOString(),
        },
        {
          title: '普通快讯',
          tags: ['财经'],
          sortTime: new Date().toISOString(),
        },
      ],
    }),
  )
  await page.goto('/')
  const nav = page.getByRole('navigation')
  await nav.getByText('添加来源').click()
  await page.locator('.ant-select-selector').first().click()
  await page.getByText('同花顺快讯', { exact: true }).last().click()
  await page.getByRole('switch', { name: '屏蔽消息标签' }).click()
  await page.getByRole('button', { name: '屏蔽公告' }).click()
  await page.getByText('查看预览').click()
  await expect(page.getByText('公司公告')).toBeVisible()
  await page.getByLabel('统一采集间隔').fill('15')
  await page.getByText('保存设置', { exact: true }).click()
  await expect(nav.getByText('美股', { exact: true })).toBeAttached()
  await page.reload()
  await page.setViewportSize({ width: 1104, height: 1094 })
  const group = nav.getByRole('button', { name: '同花顺快讯', exact: true })
  await expect(group).toBeVisible()
  expect(
    await group.evaluate((el) => {
      const label = el.querySelector('span')!
      const range = document.createRange()
      range.selectNodeContents(label)
      return range.getClientRects().length === 1 && label.scrollWidth <= label.clientWidth
    }),
  ).toBe(true)
  await nav.getByLabel('收起同花顺').click()
  await expect(nav.getByText('港股')).toHaveCount(0)
  await nav.getByLabel('展开同花顺').click()
  const request = page.waitForRequest((req) => req.url().includes('/api/messages?provider=hithink'))
  await nav.getByText('同花顺快讯').click()
  await request
  await nav.getByLabel('来源管理').click()
  await expect(page.getByLabel('统一采集间隔')).toHaveValue('15')
  await expect(page.getByText('最近 3 天可过滤 1 条')).toBeVisible()
  await page.getByLabel('统一采集间隔').fill('25')
  await page.getByRole('button', { name: '屏蔽财经' }).click()
  const config = await (await page.request.get('/api/sources')).json()
  const headers = { origin: new URL(page.url()).origin }
  const rss = await page.request.put('/api/sources/draft-test', {
    headers,
    data: {
      revision: config.revision,
      source: {
        id: 'draft-test',
        type: 'rss',
        name: '草稿测试',
        enabled: false,
        url: 'https://example.org/rss',
      },
    },
  })
  expect(rss.ok()).toBe(true)
  await expect(page.getByLabel('启停 草稿测试')).toBeAttached()
  await expect(page.getByLabel('统一采集间隔')).toHaveValue('25')
  await expect(page.getByText('最近 3 天可过滤 2 条')).toBeVisible()
  await page.getByText('保存设置', { exact: true }).click()
  await expect(page.getByText('同花顺设置已保存')).toBeVisible()
  const saved = await (await page.request.get('/api/sources')).json()
  expect(saved.group.filter.excludedTags).toEqual(['公告', '财经'])
  await page.request.delete('/api/sources/draft-test?revision=' + saved.revision, { headers })
  await expect(page.getByLabel('启停 草稿测试')).toHaveCount(0)
  await page.getByLabel('统一采集间隔').fill('30')
  const current = await (await page.request.get('/api/sources')).json()
  const changed = await page.request.put('/api/sources/hithink/group', {
    headers,
    data: {
      ...current.group,
      revision: current.revision,
      interval: 20,
      confirmed: false,
      channels: current.items.map((item: { channel: string }) => item.channel),
    },
  })
  expect(changed.ok()).toBe(true)
  await expect(page.getByText('保存设置', { exact: true })).toBeDisabled()
  await expect(page.getByLabel('统一采集间隔')).toHaveValue('30')
  await page.getByText('放弃草稿并载入').click()
  await expect(page.getByLabel('统一采集间隔')).toHaveValue('20')
  await expect(page.getByText('采集栏目', { exact: true })).toBeVisible()
  await expect(page.getByRole('switch', { name: '屏蔽消息标签' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 820 })
  const drawer = page.locator('.ant-drawer-body')
  await expect.poll(() => drawer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.getByText('删除来源', { exact: true }).click()
  await page.locator('.ant-popconfirm .ant-btn-primary').click()
  await expect(nav.getByText('同花顺快讯')).toHaveCount(0)
})
