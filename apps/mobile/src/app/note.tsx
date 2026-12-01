/**
 * One file of the vault. Notes open in the desktop's editor, for reading; the
 * "Editar" button turns it into the same live preview the desktop writes in,
 * and what is typed is saved by itself. Images open as images, and HTML pages
 * live, for reading, as on a phone or laid out as on a computer. PDF, Bases and
 * code get their viewers in the next deliveries of stage 8, and say so instead
 * of showing nothing.
 *
 * The screen holds the file's id, not its path. Renaming or moving the note,
 * here or on another device, changes its title and nothing else: the editor,
 * the caret and the keyboard stay where they are.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import * as ImagePicker from 'expo-image-picker'
import { File } from 'expo-file-system'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { isTextFile, viewerOf } from '@markdown-viewer/core/fs'
import { log } from '@markdown-viewer/core/log'
import NoteEditor, { type EditorCommand } from '../dom/NoteEditor'
import { MarkdownBar } from '../ui/MarkdownBar'
import { HtmlPage } from '../ui/HtmlPage'
import { OutsideFile } from '../ui/OutsideFile'
import BaseScreen from '../dom/BaseScreen'
import type { BaseFile } from '@markdown-viewer/core/bases'
import { bytesToBase64 } from '../vault/base64'
import { PhoneFiles } from '../vault/storage'
import {
  attachImage,
  fileOf,
  idAt,
  isOwnWrite,
  nameProblem,
  readFile,
  readText,
  relocate,
  saveText,
  togglePin,
  useVault,
} from '../vault/runtime'
import { colors, radius } from '../ui/theme'
import { Check, Monitor, Pencil, Pin, PinOff, Smartphone } from 'lucide-react-native'

const files = new PhoneFiles()
/** "Modo computador" for HTML pages, kept while the app is open. */
let desktopLayout = false

const LATER: Record<string, string> = {
  code: 'código',
}

/** What is on screen: one version of the file, read from the device. */
interface Shown {
  id: string
  text?: string
  /** Goes up each time a version from outside the editor is read. */
  revision: number
  imageUri?: string
  error?: string
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Room for the keyboard: the window does not shrink for it (edge to edge). */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    // From the top of the keyboard to the bottom of the screen: the height it
    // reports leaves out the strip under the keys.
    const shown = Keyboard.addListener('keyboardDidShow', (event) =>
      setHeight(
        Math.max(
          event.endCoordinates.height,
          Dimensions.get('screen').height - event.endCoordinates.screenY,
        ),
      ),
    )
    const hidden = Keyboard.addListener('keyboardDidHide', () => setHeight(0))
    return () => {
      shown.remove()
      hidden.remove()
    }
  }, [])
  return height
}

export default function Note() {
  const { id, edit } = useLocalSearchParams<{ id: string; edit?: string }>()
  return <NoteView id={id} edit={edit === '1'} />
}

interface NoteViewProps {
  id: string
  /** Opens with the editor on and the caret in the name: a note just made. */
  edit?: boolean
  /**
   * Inside the tablet's right panel instead of a screen of its own: the title
   * and the buttons go in a bar of the panel, and links open in the panel.
   */
  embedded?: boolean
  onOpenNote?: (id: string) => void
}

/** One file of the vault, as a screen of its own or as the tablet's right panel. */
export function NoteView({ id, edit = false, embedded = false, onOpenNote }: NoteViewProps) {
  const vault = useVault()
  const file = useMemo(
    () => vault.files.find((item) => item.fileId === id) ?? null,
    [vault.files, id],
  )
  const path = file?.path ?? null
  // Kept after the file is gone, so the screen can still say which one it was.
  const [lastName, setLastName] = useState('')
  const name = path ? path.slice(path.lastIndexOf('/') + 1) : lastName
  if (name !== lastName) setLastName(name)
  const viewer = viewerOf(name)
  const isNote = isTextFile(name)
  const hash = file?.hash ?? null

  const [editing, setEditing] = useState(edit)
  // A note made a moment ago starts with the caret in its name.
  const [naming, setNaming] = useState(edit)
  const [shown, setShown] = useState<Shown | null>(null)
  // The editor is a web view, which takes a moment to start: until it says the
  // note is drawn, the screen shows that it is on its way.
  const [drawn, setDrawn] = useState(false)
  const onReady = useCallback(async () => setDrawn(true), [])
  const [saveError, setSaveError] = useState<string | null>(null)
  const [command, setCommand] = useState<{ id: number; name: EditorCommand } | null>(null)
  const sendCommand = useCallback(
    (name: EditorCommand) => setCommand((last) => ({ id: (last?.id ?? 0) + 1, name })),
    [],
  )
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardHeight()
  /** Whether the editor already has a version of this file to write over. */
  const opened = useRef<string | null>(null)

  // Reads the file when it is first opened and when a version arrives that the
  // editor here did not write. Keyed by id and version, never by path.
  useEffect(() => {
    if (hash === null) return
    const now = fileOf(id)
    if (!now) return
    // The editor's own text, saved and coming back: it already has it, and
    // loading it would put it over what was typed since.
    if (isNote && opened.current === id && isOwnWrite(id, hash)) return
    // A note open in the editor loaded again: what puts a version over the
    // text being typed, so it is always in the log, with the version it was.
    if (isNote && opened.current === id) {
      log.info('nota', 'recarregada de fora', { versao: hash.slice(0, 8) })
    }
    let live = true
    const show = (value: Omit<Shown, 'id' | 'revision'>) => {
      if (!live) return
      opened.current = id
      setShown((old) => ({ id, revision: (old?.revision ?? 0) + 1, ...value }))
    }
    const load =
      isNote || viewer === 'base'
        ? readText(now.path).then((text) => show({ text }))
        : viewer === 'image'
          ? readFile(now.path).then(() => show({ imageUri: files.uri(now.path) + '?v=' + hash }))
          : Promise.resolve()
    load.catch((e: unknown) => show({ error: messageOf(e) }))
    return () => {
      live = false
    }
  }, [id, hash, isNote, viewer])

  const current = shown?.id === id ? shown : null
  const text = current?.text ?? null
  const imageUri = current?.imageUri ?? null
  const error = current?.error ?? null

  const paths = useMemo(() => vault.index.paths, [vault.index])
  const aliases = useMemo(() => {
    const out: [string, string][] = []
    for (const item of Object.values(vault.index.files))
      for (const alias of item.aliases) out.push([alias, item.path])
    return out
  }, [vault.index])

  // What a Base reads: the notes of the index, with their properties.
  const baseFiles: BaseFile[] = useMemo(
    () =>
      viewer !== 'base'
        ? []
        : Object.values(vault.index.files)
            .filter((item) => /\.(md|markdown)$/i.test(item.path))
            .map((item) => ({
              path: item.path,
              tags: item.tags,
              links: item.links,
              embeds: item.embeds,
              properties: item.properties,
            })),
    [viewer, vault.index],
  )

  const readFileBase64 = useCallback(
    async (wanted: string) => bytesToBase64(await readFile(wanted)),
    [],
  )
  // The answer to this call goes back into the note's web view; navigating in
  // the same moment took that view off screen first and the answer had nowhere
  // to land. The next note opens just after.
  const openLink = useCallback(
    async (target: string) => {
      const targetId = idAt(target)
      if (!targetId) return
      setTimeout(() => {
        if (onOpenNote) onOpenNote(targetId)
        else router.push({ pathname: '/note', params: { id: targetId } })
      }, 50)
    },
    [onOpenNote],
  )

  const onChange = useCallback(
    async (next: string) => {
      // The screen keeps what the editor has, without counting it as a version
      // from outside. If Android restarts the web view, the editor is built
      // from this, and not from a text that is several saves old.
      setShown((old) => (old?.id === id ? { ...old, text: next } : old))
      try {
        await saveText(id, next)
        setSaveError(null)
      } catch (e) {
        setSaveError(messageOf(e))
      }
    },
    [id],
  )

  const rename = useCallback(
    async (stem: string) => {
      const problem = nameProblem(stem)
      if (problem) return problem
      const now = fileOf(id)
      if (!now) return 'Esta nota não existe mais no vault.'
      const slash = now.path.lastIndexOf('/')
      const old = now.path.slice(slash + 1)
      const dot = old.lastIndexOf('.')
      const target = now.path.slice(0, slash + 1) + stem.trim() + (dot > 0 ? old.slice(dot) : '')
      try {
        await relocate(now.path, target)
      } catch (e) {
        return messageOf(e)
      }
      setNaming(false)
      return null
    },
    [id],
  )

  const pickImage = useCallback(
    async (source: 'camera' | 'library') => {
      try {
        if (source === 'camera') {
          const permission = await ImagePicker.requestCameraPermissionsAsync()
          if (!permission.granted) return null
        }
        const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85 }
        const result =
          source === 'camera'
            ? await ImagePicker.launchCameraAsync(options)
            : await ImagePicker.launchImageLibraryAsync(options)
        const asset = result.canceled ? null : result.assets[0]
        if (!asset) return null
        const fromName = /\.([a-z0-9]{2,5})$/i.exec(asset.fileName ?? asset.uri)?.[1]
        const fromType = asset.mimeType?.split('/')[1]
        const extension = (fromName ?? fromType ?? 'jpg').toLowerCase().replace('jpeg', 'jpg')
        return await attachImage(id, await new File(asset.uri).bytes(), extension)
      } catch (e) {
        setSaveError(messageOf(e))
        return null
      }
    },
    [id],
  )

  const title = name.replace(/\.(md|markdown|base)$/i, '')
  const toggleEditing = useCallback(() => {
    setEditing((on) => !on)
    setNaming(false)
  }, [])
  const [desktop, setDesktop] = useState(desktopLayout)
  const toggleDesktop = useCallback(() => {
    setDesktop((on) => {
      desktopLayout = !on
      return !on
    })
  }, [])
  const htmlRight = useCallback(
    () => (
      <Pressable
        onPress={toggleDesktop}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel={desktop ? 'Ver como no celular' : 'Ver como no computador'}
      >
        {desktop ? (
          <Smartphone size={21} color={colors.accentText} strokeWidth={1.75} />
        ) : (
          <Monitor size={21} color={colors.textSecondary} strokeWidth={1.75} />
        )}
      </Pressable>
    ),
    [desktop, toggleDesktop],
  )
  const pinned = vault.pins.includes(id)
  const headerRight = useCallback(
    () => (
      <View style={styles.headerActions}>
        <Pressable
          onPress={() => void togglePin(id)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={pinned ? 'Tirar do widget' : 'Fixar no widget'}
        >
          {pinned ? (
            <PinOff size={21} color={colors.accentText} strokeWidth={1.75} />
          ) : (
            <Pin size={21} color={colors.textSecondary} strokeWidth={1.75} />
          )}
        </Pressable>
        <Pressable
          onPress={toggleEditing}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={editing ? 'Concluir' : 'Editar'}
        >
          {editing ? (
            <Check size={23} color={colors.accentText} strokeWidth={2.25} />
          ) : (
            <Pencil size={21} color={colors.textSecondary} strokeWidth={1.75} />
          )}
        </Pressable>
      </View>
    ),
    [editing, toggleEditing, pinned, id],
  )

  return (
    <View style={[styles.screen, { paddingBottom: keyboard > 0 ? keyboard : insets.bottom }]}>
      {embedded ? (
        <View style={styles.panelBar}>
          <Text style={styles.panelTitle} numberOfLines={1}>
            {title}
          </Text>
          {isNote && file ? headerRight() : viewer === 'html' && file ? htmlRight() : null}
        </View>
      ) : (
        <Stack.Screen
          options={{
            title,
            headerRight:
              isNote && file ? headerRight : viewer === 'html' && file ? htmlRight : undefined,
          }}
        />
      )}
      {saveError ? <Text style={styles.saveError}>Não deu para salvar: {saveError}</Text> : null}
      {vault.phase === 'loading' ? (
        <ActivityIndicator style={styles.loading} color={colors.textSecondary} />
      ) : !file && vault.phase === 'ready' ? (
        <Text style={styles.message}>
          {name
            ? `"${name}" não está mais no vault: foi apagada ou substituída em outro aparelho.`
            : 'Este arquivo não está no vault.'}
        </Text>
      ) : error ? (
        <Text style={styles.message}>Não deu para abrir: {error}</Text>
      ) : isNote ? (
        text === null || path === null ? (
          <ActivityIndicator style={styles.loading} color={colors.textSecondary} />
        ) : (
          <View style={styles.editorBox}>
            <NoteEditor
              onReady={onReady}
              text={text}
              revision={current?.revision ?? 0}
              path={path}
              title={title}
              paths={paths}
              aliases={aliases}
              editing={editing}
              naming={naming}
              readFileBase64={readFileBase64}
              openLink={openLink}
              onChange={onChange}
              rename={rename}
              pickImage={pickImage}
              command={command}
              dom={{ style: { flex: 1, backgroundColor: colors.bgApp } }}
            />
            {drawn ? null : (
              <View style={styles.cover} pointerEvents="none">
                <ActivityIndicator color={colors.textSecondary} />
              </View>
            )}
          </View>
        )
      ) : viewer === 'base' ? (
        text === null ? (
          <ActivityIndicator style={styles.loading} color={colors.textSecondary} />
        ) : (
          <BaseScreen
            name={title}
            text={text}
            files={baseFiles}
            ready={vault.index.done}
            readFileBase64={readFileBase64}
            openNote={openLink}
            dom={{ style: { flex: 1, backgroundColor: colors.bgContent } }}
          />
        )
      ) : viewer === 'html' && path && hash ? (
        <HtmlPage path={path} hash={hash} desktop={desktop} />
      ) : viewer === 'image' ? (
        imageUri ? (
          <ScrollView maximumZoomScale={4} contentContainerStyle={styles.imageBox}>
            <Image source={{ uri: imageUri }} style={styles.image} resizeMode="contain" />
          </ScrollView>
        ) : (
          <ActivityIndicator style={styles.loading} color={colors.textSecondary} />
        )
      ) : file && path ? (
        <OutsideFile
          path={path}
          name={name}
          size={file.size}
          local={file.local}
          openAtOnce={viewer === 'pdf'}
          note={
            viewer && LATER[viewer]
              ? `O visualizador de ${LATER[viewer]} ainda não chegou ao celular.`
              : undefined
          }
        />
      ) : null}
      {isNote && file && editing && text !== null ? <MarkdownBar onPress={sendCommand} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgApp },
  loading: { marginTop: 40 },
  panelBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    minHeight: 52,
    paddingHorizontal: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  panelTitle: { flex: 1, color: colors.textPrimary, fontSize: 16, fontWeight: '600' },
  editorBox: { flex: 1 },
  cover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingTop: 40,
    backgroundColor: colors.bgApp,
  },
  message: { color: colors.textSecondary, fontSize: 15, lineHeight: 22, padding: 20 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 22 },
  saveError: {
    color: colors.accentText,
    fontSize: 13,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  imageBox: { flexGrow: 1, justifyContent: 'center' },
  image: { width: '100%', aspectRatio: 1 },
  card: {
    margin: 20,
    borderRadius: radius.lg,
    backgroundColor: colors.surface1,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  cardTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '600',
    paddingHorizontal: 20,
    paddingTop: 18,
  },
})
