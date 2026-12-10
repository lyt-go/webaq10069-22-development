import { expect, test, delayProfile, gotoDesk, resetLedger } from './handoff.fixture'

test.describe('剖面访问挂起与交班（真实浏览器）', () => {
  test('点击即发出剖面脚本，响应可延迟到 472ms；挂起后迟到响应由原受理办成并核验为原分片', async ({ page }) => {
    delayProfile(page, 472)
    await resetLedger(page)
    await gotoDesk(page)

    const startedAt = Date.now()
    await page.getByTestId('open-profile').click()

    // 脚本已经发出但结果还没回来：立即挂起原复查。
    const suspended = await page.evaluate(() => {
      const api = window.__desk
      const active = api.currentVisit()
      if (!active) throw new Error('点击后未建立受理')
      return { active, handoff: api.suspendActiveVisit() }
    })
    expect(suspended.active.visitId).toMatch(/^VISIT-/)
    expect(suspended.handoff?.handoffId).toMatch(/^HAND-/)

    // 响应到达，页面渲染三段剖面。
    await expect(page.locator('#profile li')).toHaveCount(3)
    const elapsed = Date.now() - startedAt
    expect(elapsed).toBeGreaterThanOrEqual(400)

    // 交班复查台能读出：原受理交班后继续办成、采用的是哪次接收、延迟多少。
    await page.goto('/handoff')
    const visitRow = page.getByTestId(`visit-${suspended.active.visitId}`)
    await expect(visitRow).toHaveAttribute('data-status', '已解析')
    // 注入延迟为 472ms，实测到达耗时受调度影响略上浮，按区间断言。
    await expect(visitRow).toContainText('4')
    const latencyText = (await visitRow.locator('td').nth(6).textContent())!.trim()
    const latencyMs = Number(latencyText.replace(' ms', ''))
    expect(latencyMs).toBeGreaterThanOrEqual(450)
    expect(latencyMs).toBeLessThan(900)

    const handoffRow = page.getByTestId(`handoff-${suspended.handoff!.handoffId}`)
    await expect(handoffRow).toContainText('交班后原受理继续办成')
    const receptionId = await handoffRow.locator('td').nth(5).textContent()
    expect(receptionId).toMatch(/^RECV-/)

    const receptionRow = page.getByTestId(`reception-${receptionId}`)
    await expect(receptionRow).toContainText('原受理')
    await expect(receptionRow).toContainText('通过')
    await expect(receptionRow).toContainText('CHUNK-PROFILE-001 / 3 段')
  })

  test('两张标签同时点同一剖面：一个标签成功不能顶替另一个挂起受理的判定', async ({ browser }) => {
    const context = await browser.newContext()
    const tabA = await context.newPage()
    const tabB = await context.newPage()
    delayProfile(tabA, 472)
    delayProfile(tabB, 472)
    await resetLedger(tabA)

    await tabA.goto('/desk.html?entryId=6')
    await tabB.goto('/desk.html?entryId=6')
    await tabA.getByTestId('open-profile').click()
    await tabB.getByTestId('open-profile').click()

    // 两个标签各自建立独立受理（不同 visitId / 令牌）。
    const activeA = await tabA.evaluate(() => window.__desk.currentVisit())
    const activeB = await tabB.evaluate(() => window.__desk.currentVisit())
    expect(activeA).not.toBeNull()
    expect(activeB).not.toBeNull()
    expect(activeA!.visitId).not.toBe(activeB!.visitId)

    // A 标签把原访问移交出去（挂起时资格仍有效）。
    const handoffA = await tabA.evaluate(() => window.__desk.suspendActiveVisit())
    expect(handoffA).not.toBeNull()

    // B 标签先拿到三段并成功。
    await expect(tabB.locator('#profile li')).toHaveCount(3)
    const visitB = await tabB.evaluate(() => window.__desk.currentVisit())

    // A 的迟到真实响应随后完整到达。
    await expect(tabA.locator('#profile li')).toHaveCount(3)

    await tabA.goto('/handoff')
    const handoffRow = tabA.getByTestId(`handoff-${handoffA!.handoffId}`)
    await expect(handoffRow).toContainText('交班后原受理继续办成')
    const usedByA = (await handoffRow.locator('td').nth(5).textContent())!.trim()

    // A 采用的接收必须属于 A 自己的受理，不能拿 B 的成功填账。
    const receptionRow = tabA.getByTestId(`reception-${usedByA}`)
    await expect(receptionRow).toContainText(activeA!.visitId)
    const tableText = await tabA.getByTestId('reception-table').innerText()
    expect(tableText).toContain(activeA!.visitId)
    expect(tableText).toContain(activeB!.visitId)
    expect(usedByA).not.toBe(visitB!.visitId)

    await context.close()
  })

  test('挂起时原执行资格已结束：恢复被拒，只能从原受理另起独立复查并据新接收办结', async ({ page }) => {
    delayProfile(page, 472)
    await resetLedger(page)
    await gotoDesk(page)

    await page.getByTestId('open-profile').click()
    const active = await page.evaluate(() => window.__desk.currentVisit())
    expect(active).not.toBeNull()

    // 先注销原执行资格，再挂起。
    await page.evaluate((visitId) => window.__desk.revokeToken(visitId), active!.visitId)
    const handoff = await page.evaluate(() => window.__desk.suspendActiveVisit())
    expect(handoff).not.toBeNull()

    const resume = await page.evaluate((visitId) => window.__desk.resumeOriginal(visitId), active!.visitId)
    expect(resume.resumable).toBe(false)
    expect(resume.reason).toContain('执行资格已经结束')

    // 原响应迟到：留痕但不被采用，原受理终止。
    await expect(page.locator('#profile li')).toHaveCount(3)

    // 接班人从动态导入打开原记录、另起独立复查并办结。
    const reviewResult = await page.evaluate(async (visitId) => {
      const api = window.__desk
      const expectation = await api.currentProfileExpectation()
      const { review } = api.startIndependentReview(visitId)
      const outcome = api.recordReviewReception(visitId, {
        chunkId: expectation.chunkId,
        segmentCount: expectation.segmentCount,
        checksum: expectation.checksum,
      })
      const download = api.saveEvidence({
        visitId,
        handoffId: review.handoffId,
        reviewId: review.reviewId,
        kind: '独立复查取证',
        filename: `${review.reviewId}-profile.txt`,
        content: `复查 ${review.reviewId} 接收 ${outcome.reception.receptionId}`,
      })
      return { review, reception: outcome.reception, download }
    }, active!.visitId)

    await page.goto('/handoff')
    const handoffRow = page.getByTestId(`handoff-${handoff!.handoffId}`)
    await expect(handoffRow).toContainText('独立复查')
    await expect(handoffRow).toContainText(reviewResult.reception.receptionId)

    const reviewRow = page.getByTestId(`review-row-${reviewResult.review.reviewId}`)
    await expect(reviewRow).toContainText('已办结')
    await expect(reviewRow).toContainText(reviewResult.reception.receptionId)

    // 原接收与复查接收各自留痕，复查采用的是独立复查的新接收，不是原接收。
    const tableText = await page.getByTestId('reception-table').innerText()
    const originalRecv = tableText.match(/RECV-\d{4}/g) ?? []
    expect(new Set(originalRecv).size).toBeGreaterThanOrEqual(2)
    const downloadRow = page.getByTestId(`download-${reviewResult.download.downloadId}`)
    await expect(downloadRow).toContainText('独立复查取证')
    await expect(downloadRow).toContainText(reviewResult.download.checksum)
  })

  test('实际关闭原标签后另试一轮：需要重新取证，两次下载都可回查', async ({ browser }) => {
    const context = await browser.newContext()
    const tabA = await context.newPage()
    delayProfile(tabA, 472)
    await resetLedger(tabA)
    await tabA.goto('/desk.html?entryId=6')
    await tabA.getByTestId('open-profile').click()

    const active = await tabA.evaluate(() => window.__desk.currentVisit())
    expect(active).not.toBeNull()
    const handoff = await tabA.evaluate(() => window.__desk.suspendActiveVisit())

    // 第一轮先做一次取证下载。
    const firstDownload = await tabA.evaluate((visitId) => {
      const api = window.__desk
      return api.saveEvidence({
        visitId,
        handoffId: null,
        reviewId: null,
        kind: '原始下载回查',
        filename: `${visitId}-round1.txt`,
        content: `第一轮取证 ${visitId}`,
      })
    }, active!.visitId)

    // 实际关闭原标签：先由页面关闭流程注销执行资格，再真正关页。
    await tabA.evaluate(() => window.__desk.markPageClosed('原标签页实际关闭（pagehide）'))
    await tabA.close()

    // 另开一个标签（接班人）先在复查台读到关闭痕迹。
    const tabB = await context.newPage()
    // 接班人重新取证走同样的剖面链路与延迟，取回的分片才与原受理同形态、同校验和。
    delayProfile(tabB, 472)
    await tabB.goto('/handoff')
    const visitRow = tabB.getByTestId(`visit-${active!.visitId}`)
    await expect(visitRow).toContainText('随页关闭')
    const handoffRow = tabB.getByTestId(`handoff-${handoff!.handoffId}`)
    await expect(handoffRow).toContainText('页已关')

    // 恢复判定要求重新取证。
    const closedVisit = await tabB.evaluate((visitId) => {
      const storage = JSON.parse(localStorage.getItem('chunk-station:handoff:visits') || '[]')
      return storage.find((v: { visitId: string }) => v.visitId === visitId)
    }, active!.visitId)
    expect(closedVisit.tokenStatus).toBe('随页关闭')

    // 接班人从动态导入打开原记录所在入口，发起独立复查、重新取证并办结。
    await tabB.goto('/desk.html?entryId=6')
    const second = await tabB.evaluate(async (visitId) => {
      const api = window.__desk
      const expectation = await api.currentProfileExpectation()
      const { review } = api.startIndependentReview(visitId)
      const outcome = api.recordReviewReception(visitId, {
        chunkId: expectation.chunkId,
        segmentCount: expectation.segmentCount,
        checksum: expectation.checksum,
      })
      const download = api.saveEvidence({
        visitId,
        handoffId: review.handoffId,
        reviewId: review.reviewId,
        kind: '独立复查重新取证',
        filename: `${review.reviewId}-round2.txt`,
        content: `第二轮取证 ${review.reviewId} 接收 ${outcome.reception.receptionId}`,      })
      return { review, reception: outcome.reception, download }
    }, active!.visitId)

    // 两次下载都留在台账里，回到复查台可按校验和回查。
    await tabB.goto('/handoff')
    const downloadTable = tabB.getByTestId('download-table')
    await expect(downloadTable).toContainText(firstDownload.downloadId)
    await expect(downloadTable).toContainText(second.download.downloadId)
    await expect(tabB.getByTestId(`download-${firstDownload.downloadId}`)).toContainText(firstDownload.checksum)
    await expect(tabB.getByTestId(`download-${second.download.downloadId}`)).toContainText(second.download.checksum)

    const reviewRow = tabB.getByTestId(`review-row-${second.review.reviewId}`)
    await expect(reviewRow).toContainText('已办结')
    await expect(reviewRow).toContainText(second.reception.receptionId)

    await context.close()
  })
})
