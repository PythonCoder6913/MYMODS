
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
	Bold,
	Italic,
	Strikethrough,
	Heading1,
	Heading2,
	List,
	ListOrdered,
	Quote,
	Undo2,
	Redo2,
} from "lucide-react";
import { useEffect } from "react";

function normalizeEditorContent(value) {
	const raw = String(value || "");

	if (
		typeof DOMParser === "undefined" ||
		!/&lt;\/?(?:p|h[1-6]|ul|ol|li|strong|em|b|i|blockquote|br)\b/i.test(raw)
	) {
		return raw;
	}

	const parsed = new DOMParser().parseFromString(raw, "text/html");
	return parsed.body.textContent || "";
}

export default function StorageEditor({
	content = "",
	onChange,
	editable = true,
}) {
	const editor = useEditor({
		extensions: [StarterKit],
		content: normalizeEditorContent(content),
		editable,
		immediatelyRender: false,
		onUpdate: ({ editor }) => {
			onChange?.(editor.getHTML());
		},
		editorProps: {
			attributes: {
				class: "storage-editor-content",
				spellcheck: "true",
			},
		},
	});

	useEffect(() => {
		if (!editor) return;

		editor.setEditable(editable);
	}, [editor, editable]);

	useEffect(() => {
		if (!editor) return;

		const currentContent = editor.getHTML();
		const nextContent = normalizeEditorContent(content);

		if (currentContent !== nextContent) {
			editor.commands.setContent(nextContent, {
				emitUpdate: false,
			});
		}
	}, [content, editor]);

	if (!editor) return null;

	const toolbarItems = [
		{
			icon: Bold,
			label: "Bold",
			action: () => editor.chain().focus().toggleBold().run(),
			active: editor.isActive("bold"),
		},
		{
			icon: Italic,
			label: "Italic",
			action: () => editor.chain().focus().toggleItalic().run(),
			active: editor.isActive("italic"),
		},
		{
			icon: Strikethrough,
			label: "Strikethrough",
			action: () => editor.chain().focus().toggleStrike().run(),
			active: editor.isActive("strike"),
		},
		{
			icon: Heading1,
			label: "Heading 1",
			action: () =>
				editor.chain().focus().toggleHeading({ level: 1 }).run(),
			active: editor.isActive("heading", { level: 1 }),
		},
		{
			icon: Heading2,
			label: "Heading 2",
			action: () =>
				editor.chain().focus().toggleHeading({ level: 2 }).run(),
			active: editor.isActive("heading", { level: 2 }),
		},
		{
			icon: List,
			label: "Bullet list",
			action: () => editor.chain().focus().toggleBulletList().run(),
			active: editor.isActive("bulletList"),
		},
		{
			icon: ListOrdered,
			label: "Ordered list",
			action: () => editor.chain().focus().toggleOrderedList().run(),
			active: editor.isActive("orderedList"),
		},
		{
			icon: Quote,
			label: "Blockquote",
			action: () => editor.chain().focus().toggleBlockquote().run(),
			active: editor.isActive("blockquote"),
		},
		{
			icon: Undo2,
			label: "Undo",
			action: () => editor.chain().focus().undo().run(),
			disabled: !editor.can().undo(),
		},
		{
			icon: Redo2,
			label: "Redo",
			action: () => editor.chain().focus().redo().run(),
			disabled: !editor.can().redo(),
		},
	];

	return (
		<div className={`storage-editor ${editable ? "is-editable" : "is-readonly"}`}>
			{editable && (
				<div className="storage-editor-toolbar">
					{toolbarItems.map((item) => {
						const Icon = item.icon;

						return (
							<button
								key={item.label}
								type="button"
								className={`storage-editor-tool ${
									item.active ? "active" : ""
								}`}
								title={item.label}
								aria-label={item.label}
								aria-pressed={item.active || false}
								disabled={item.disabled}
								onClick={item.action}
							>
								<Icon size={17} />
							</button>
						);
					})}
				</div>
			)}

			<EditorContent editor={editor} />
		</div>
	);
}
