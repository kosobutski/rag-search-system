import { access, readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'

const qdrant = process.env.QDRANT_URL
const collection = process.env.QDRANT_COLLECTION || 'guap_docs'

async function waitForQdrant() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(new URL('/readyz', qdrant))
      if (response.ok) return
    } catch { /* Qdrant is still starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  throw new Error('Qdrant не запустился за две минуты')
}

async function run(script) {
  await new Promise((resolve, reject) => {
    const child = spawn('node', [script], { stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`${script} завершился с кодом ${code}`)))
  })
}

await waitForQdrant()

const countUrl = new URL(`/collections/${encodeURIComponent(collection)}/points/count`, qdrant)
const response = await fetch(countUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ exact: true }),
})
if (response.ok) {
  const body = await response.json()
  if (body.result?.count > 0) {
    console.log(`Qdrant: коллекция ${collection} уже содержит ${body.result.count} фрагментов. Повторная загрузка не нужна.`)
    process.exit(0)
  }
  throw new Error(`Коллекция ${collection} уже существует, но пуста. Автоматическая загрузка не будет её пересоздавать.`)
} else if (response.status !== 404) {
  throw new Error(`Не удалось проверить коллекцию Qdrant: HTTP ${response.status}`)
}

const catalog = JSON.parse(await readFile('data/catalog.json', 'utf8'))
let chunksMissing = false
for (const doc of catalog) {
  try {
    await access(`data/chunks/${doc.id}.json`)
  } catch {
    chunksMissing = true
    break
  }
}
if (chunksMissing) {
  console.log('Готовых фрагментов нет. Разбиваю PDF-документы...')
  await run('dist/scripts/chunk.js')
}

console.log('Загружаю фрагменты в Qdrant...')
await run('dist/scripts/ingest.js')
