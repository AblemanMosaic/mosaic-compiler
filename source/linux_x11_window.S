/* Raw X11 effect body for the Linux compiler's system window binding.
 * Called with Win64 arguments: rcx command, rdx command size, r8 event,
 * r9 event size; r13 points to one persistent pointer cell and r15 is the
 * initial Linux process stack. No libc, Xlib, linker, or external host.
 * The checked-in compiler source embeds the assembled position-independent
 * bytes. This file is the human-readable source of those bytes.
 */
.intel_syntax noprefix
.text
.global mosaic_x11_window
mosaic_x11_window:
    push rbp
    push rbx
    push rsi
    push rdi
    push r14
    push r15
    mov rbp, rcx
    mov r14, r8
    mov rsi, [r13]
    mov eax, dword ptr [rbp]
    cmp eax, 100
    je open_window
    test rsi, rsi
    jz fail
    mov ebx, dword ptr [rsi]
    cmp ebx, 0
    jle fail
    cmp eax, 101
    je poll_event
    cmp eax, 104
    je wait_event
    cmp eax, 102
    je close_window
    cmp eax, 2
    je fill_rect
    cmp eax, 3
    je frame_rect
    cmp eax, 1
    je draw_label
    jmp fail

open_window:
    test rsi, rsi
    jnz fail                 /* one live window per process */
    mov eax, 9               /* mmap writable state and wire buffer */
    xor edi, edi
    mov esi, 32768
    mov edx, 3
    mov r10d, 34
    mov r8, -1
    xor r9d, r9d
    syscall
    cmp rax, -4095
    jae fail
    mov rsi, rax
    mov [r13], rsi
    mov dword ptr [rsi], -1
    mov dword ptr [rsi + 192], 1 /* opening; clean up if a later step fails */
    /* Find DISPLAY in the environment on the original process stack. */
    mov rdi, [r15]
    lea rdi, [r15 + rdi*8 + 16]
env_next:
    mov rdx, [rdi]
    test rdx, rdx
    jz fail
    cmp dword ptr [rdx], 0x50534944 /* DISP */
    jne env_advance
    cmp dword ptr [rdx + 4], 0x3d59414c /* LAY= */
    je display_found
env_advance:
    add rdi, 8
    jmp env_next
display_found:
    lea rdx, [rdx + 8]
    /* Unix local DISPLAY = :N or unix/:N. */
display_colon:
    mov al, [rdx]
    test al, al
    jz fail
    cmp al, ':'
    je display_digits
    inc rdx
    jmp display_colon
display_digits:
    inc rdx
    xor ecx, ecx
digit_loop:
    movzx eax, byte ptr [rdx]
    cmp al, '0'
    jb digits_done
    cmp al, '9'
    ja digits_done
    imul ecx, ecx, 10
    sub eax, '0'
    add ecx, eax
    cmp ecx, 9999
    ja fail
    inc rdx
    jmp digit_loop
digits_done:
    /* sockaddr_un, abstract /tmp/.X11-unix/XN. */
    mov [rsi + 44], ecx
    lea rdi, [rsi + 64]
    mov word ptr [rdi], 1
    mov byte ptr [rdi + 2], 0
    lea rsi, [rip + socket_path]
    lea rdi, [rdi + 3]
    mov ecx, 16
    rep movsb
    mov rsi, [r13]
    mov eax, [rsi + 44]
    mov ecx, 10
    xor r8d, r8d
write_digits:
    xor edx, edx
    div ecx
    add dl, '0'
    mov [rsi + 96 + r8], dl
    inc r8
    test eax, eax
    jnz write_digits
    mov r9, r8
    lea rdx, [rsi + 83]
reverse_digits:
    dec r8
    mov al, [rsi + 96 + r8]
    mov [rdx], al
    inc rdx
    test r8, r8
    jnz reverse_digits
    mov [rsi + 120], r9
    call load_cookie
    mov r9, [rsi + 120]
    /* socket(AF_UNIX, SOCK_STREAM, 0). */
    mov eax, 41
    mov edi, 1
    mov esi, 1
    xor edx, edx
    syscall
    test eax, eax
    js fail
    mov ebx, eax
    mov rsi, [r13]
    mov [rsi], ebx
    /* sockaddr length = family + leading NUL + path prefix + digits. */
    lea rdx, [r9 + 19]
    lea rsi, [rsi + 64]
    mov edi, ebx
    mov eax, 42
    syscall
    test eax, eax
    jns connected
    /* WSLg and some X servers publish only a filesystem Unix socket.
     * Shift the path one byte left over the leading abstract-socket NUL.
     */
    mov rsi, [r13]
    lea rdi, [rsi + 66]
    lea rsi, [rsi + 67]
    lea rcx, [r9 + 16]
    rep movsb
    mov byte ptr [rdi], 0
    mov rsi, [r13]
    lea rdx, [r9 + 19]
    lea rsi, [rsi + 64]
    mov edi, ebx
    mov eax, 42
    syscall
    test eax, eax
    js fail
connected:
    mov rsi, [r13]
    lea rdx, [rsi + 256]
    mov byte ptr [rdx], 0x6c
    mov byte ptr [rdx + 1], 0
    mov word ptr [rdx + 2], 11
    mov word ptr [rdx + 4], 0
    cmp dword ptr [rsi + 40], 1
    jne setup_no_auth
    mov word ptr [rdx + 6], 18
    mov word ptr [rdx + 8], 16
    lea rdi, [rdx + 12]
    lea r8, [rip + cookie_name]
    mov ecx, 18
copy_cookie_name:
    mov al, [r8]
    mov [rdi], al
    inc r8
    inc rdi
    dec ecx
    jnz copy_cookie_name
    mov word ptr [rdx + 30], 0
    mov rax, [rsi + 160]
    mov [rdx + 32], rax
    mov rax, [rsi + 168]
    mov [rdx + 40], rax
    mov ecx, 48
    jmp setup_send
setup_no_auth:
    mov word ptr [rdx + 6], 0
    mov word ptr [rdx + 8], 0
    mov ecx, 12
setup_send:
    mov word ptr [rdx + 10], 0
    call send_exact
    test eax, eax
    jz fail
    lea rdx, [rsi + 256]
    mov ecx, 8
    call read_exact
    test eax, eax
    jz fail
    cmp byte ptr [rsi + 256], 1
    jne fail
    movzx ecx, word ptr [rsi + 262]
    shl ecx, 2
    cmp ecx, 16000
    ja fail
    lea rdx, [rsi + 256]
    call read_exact
    test eax, eax
    jz fail
    lea rdi, [rsi + 256]
    mov eax, [rdi + 4]
    mov [rsi + 8], eax      /* window resource ID = base | 1 */
    or dword ptr [rsi + 8], 1
    or eax, 2
    mov [rsi + 12], eax     /* GC ID */
    movzx eax, word ptr [rdi + 16]
    add eax, 3
    and eax, -4
    lea rdx, [rdi + 32]
    add rdx, rax
    movzx eax, byte ptr [rdi + 21]
    shl eax, 3
    add rdx, rax
    mov eax, [rdx]
    mov [rsi + 16], eax     /* root window */
    mov eax, [rdx + 8]
    mov [rsi + 20], eax     /* white pixel */
    mov al, [rdi + 26]
    mov [rsi + 184], al     /* server's first keycode */
    movzx ecx, byte ptr [rdi + 27]
    movzx edx, byte ptr [rdi + 26]
    sub ecx, edx
    jb fail
    inc ecx
    mov [rsi + 185], cl    /* keycode count */
    /* Read the core keyboard mapping before mapping the window. The reply is
     * bounded to 16 KiB and kept away from the 16 KiB wire/setup buffer.
     */
    lea rdi, [rsi + 256]
    mov byte ptr [rdi], 101 /* GetKeyboardMapping */
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 2
    mov al, [rsi + 184]
    mov [rdi + 4], al
    mov al, [rsi + 185]
    mov [rdi + 5], al
    mov word ptr [rdi + 6], 0
    lea rdx, [rsi + 256]
    mov ecx, 8
    call send_exact
    test eax, eax
    jz fail
    lea rdx, [rsi + 256]
    mov ecx, 32
    call read_exact
    test eax, eax
    jz fail
    cmp byte ptr [rsi + 256], 1
    jne fail
    movzx ecx, byte ptr [rsi + 257]
    test ecx, ecx
    jz fail
    cmp ecx, 16
    ja fail
    mov [rsi + 186], cl
    movzx eax, byte ptr [rsi + 185]
    imul eax, ecx
    cmp eax, [rsi + 260]
    jne fail
    shl eax, 2
    cmp eax, 16000
    ja fail
    lea rdx, [rsi + 16384]
    mov ecx, eax
    call read_exact
    test eax, eax
    jz fail
    lea rdi, [rsi + 256]
    mov byte ptr [rdi], 1  /* CreateWindow */
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 10
    mov eax, [rsi + 8]
    mov [rdi + 4], eax
    mov eax, [rsi + 16]
    mov [rdi + 8], eax
    mov dword ptr [rdi + 12], 0
    mov rax, [rbp + 8]
    cmp rax, 1
    jb fail
    cmp rax, 4096
    ja fail
    mov [rdi + 16], ax
    mov rax, [rbp + 16]
    cmp rax, 1
    jb fail
    cmp rax, 4096
    ja fail
    mov [rdi + 18], ax
    mov word ptr [rdi + 20], 0
    mov word ptr [rdi + 22], 1
    mov dword ptr [rdi + 24], 0
    mov dword ptr [rdi + 28], 0x802
    mov eax, [rsi + 20]
    mov [rdi + 32], eax
    mov dword ptr [rdi + 36], 0x28005 /* key, button, expose, structure */
    lea rdx, [rsi + 256]
    mov ecx, 40
    call send_exact
    test eax, eax
    jz fail
    /* Register the ordinary window-manager close protocol before mapping. */
    lea rdx, [rip + wm_protocols_name]
    mov ecx, 12
    call intern_atom
    test eax, eax
    jz fail
    mov [rsi + 176], eax
    lea rdx, [rip + wm_delete_name]
    mov ecx, 16
    call intern_atom
    test eax, eax
    jz fail
    mov [rsi + 180], eax
    lea rdi, [rsi + 256]
    mov byte ptr [rdi], 18 /* ChangeProperty: WM_PROTOCOLS = WM_DELETE_WINDOW */
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 7
    mov eax, [rsi + 8]
    mov [rdi + 4], eax
    mov eax, [rsi + 176]
    mov [rdi + 8], eax
    mov dword ptr [rdi + 12], 4 /* predefined ATOM type */
    mov dword ptr [rdi + 16], 32 /* format, plus zero padding */
    mov dword ptr [rdi + 20], 1
    mov eax, [rsi + 180]
    mov [rdi + 24], eax
    lea rdx, [rsi + 256]
    mov ecx, 28
    call send_exact
    test eax, eax
    jz fail
    mov rsi, [r13]
    lea rdi, [rsi + 256]
    cmp qword ptr [rbp + 24], 0
    je skip_map
    mov byte ptr [rdi], 8 /* MapWindow */
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 2
    mov eax, [rsi + 8]
    mov [rdi + 4], eax
    lea rdx, [rsi + 256]
    mov ecx, 8
    call send_exact
    test eax, eax
    jz fail
skip_map:
    mov byte ptr [rdi], 55 /* CreateGC */
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 5
    mov eax, [rsi + 12]
    mov [rdi + 4], eax
    mov eax, [rsi + 8]
    mov [rdi + 8], eax
    mov dword ptr [rdi + 12], 4
    mov dword ptr [rdi + 16], 0xffffff
    lea rdx, [rsi + 256]
    mov ecx, 20
    call send_exact
    test eax, eax
    jz fail
    mov rsi, [r13]
    mov dword ptr [rsi + 192], 2 /* live window */
    jmp success

wait_event:
    /* poll(fd, POLLIN, infinity); actual packet is read by op 101. */
    cmp dword ptr [rsi + 188], 0
    jne success             /* a character follows a delivered key event */
    mov [rsi + 128], ebx
    mov word ptr [rsi + 132], 1
    mov word ptr [rsi + 134], 0
    mov eax, 7
    lea rdi, [rsi + 128]
    mov esi, 1
    mov edx, -1
    syscall
    test eax, eax
    jle fail
    jmp success

poll_event:
    mov eax, [rsi + 188]
    test eax, eax
    jz poll_socket
    mov dword ptr [rsi + 188], 0
    mov qword ptr [r14], 1
    mov qword ptr [r14 + 8], 0
    mov [r14 + 16], rax
    mov qword ptr [r14 + 24], 0
    mov qword ptr [r14 + 32], 0
    mov qword ptr [r14 + 40], 0
    mov eax, 48
    jmp done
poll_socket:
    mov eax, 45
    mov edi, ebx
    lea rsi, [rsi + 256]
    mov edx, 32
    mov r10d, 66 /* MSG_PEEK | MSG_DONTWAIT: keep a partial packet queued */
    xor r8d, r8d
    xor r9d, r9d
    syscall
    cmp eax, 32
    jne fail
    mov rsi, [r13]
    lea rdx, [rsi + 256]
    mov ecx, 32
    call read_exact
    test eax, eax
    jz fail
    lea rdi, [rsi + 256]
    movzx ecx, byte ptr [rdi]
    and ecx, 127
    mov qword ptr [r14 + 24], 0
    mov qword ptr [r14 + 32], 0
    mov qword ptr [r14 + 40], 0
    xor eax, eax
    cmp ecx, 2
    je key_event
    cmp ecx, 4
    je mouse_event
    cmp ecx, 12
    je paint_event
    cmp ecx, 17
    je close_event
    cmp ecx, 33
    je wm_close_event
    jmp fail
wm_close_event:
    cmp byte ptr [rdi + 1], 32
    jne fail
    mov edx, [rsi + 8]
    cmp [rdi + 4], edx
    jne fail
    mov edx, [rsi + 176]
    cmp [rdi + 8], edx
    jne fail
    mov edx, [rsi + 180]
    cmp [rdi + 12], edx
    jne fail
    jmp close_event
key_event:
    mov eax, 1
    movzx edx, byte ptr [rdi + 1]
    movzx ecx, byte ptr [rsi + 184]
    cmp edx, ecx
    jb key_raw
    sub edx, ecx
    movzx ecx, byte ptr [rsi + 185]
    cmp edx, ecx
    jae key_raw
    movzx ecx, byte ptr [rsi + 186]
    test ecx, ecx
    jz key_raw
    imul edx, ecx
    lea r11, [rsi + 16384]
    lea r11, [r11 + rdx*4]
    mov r10d, [r11]          /* unshifted keysym */
    mov r8d, r10d           /* selected character */
    movzx r9d, word ptr [rdi + 28] /* X11 modifier state */
    test r9d, 1             /* Shift */
    jz key_unshifted
    cmp ecx, 2
    jb key_unshifted
    mov edx, [r11 + 4]
    test edx, edx
    jz key_unshifted
    mov r8d, edx
key_unshifted:
    /* For Latin letters, Shift XOR Lock selects uppercase. */
    cmp r10d, 'a'
    jb key_character
    cmp r10d, 'z'
    ja key_character
    mov r8d, r10d
    mov edx, r9d
    shr edx, 1
    xor edx, r9d
    and edx, 1
    jz key_character
    sub r8d, 32
key_character:
    cmp r8d, 32
    jb key_control_character
    cmp r8d, 126
    jbe key_save_character
    cmp r8d, 160
    jb key_virtual
    cmp r8d, 255
    ja key_virtual
key_save_character:
    mov [rsi + 188], r8d
    jmp key_virtual
key_control_character:
    cmp r8d, 8
    je key_save_character
    cmp r8d, 9
    je key_save_character
    cmp r8d, 13
    je key_save_character
key_virtual:
    mov edx, r10d
    cmp edx, 'a'
    jb key_upper_or_digit
    cmp edx, 'z'
    ja key_upper_or_digit
    sub edx, 32
    jmp store_event
key_upper_or_digit:
    cmp edx, 'A'
    jb key_digit
    cmp edx, 'Z'
    jbe store_event
key_digit:
    cmp edx, '0'
    jb key_special
    cmp edx, '9'
    jbe store_event
key_special:
    cmp edx, 0xff54       /* Down */
    jne key_up
    mov edx, 40
    jmp store_event
key_up:
    cmp edx, 0xff52       /* Up */
    jne key_left
    mov edx, 38
    jmp store_event
key_left:
    cmp edx, 0xff51       /* Left */
    jne key_right
    mov edx, 37
    jmp store_event
key_right:
    cmp edx, 0xff53       /* Right */
    jne key_return
    mov edx, 39
    jmp store_event
key_return:
    cmp edx, 0xff0d       /* Return */
    jne key_escape
    mov dword ptr [rsi + 188], 13
    mov edx, 13
    jmp store_event
key_escape:
    cmp edx, 0xff1b       /* Escape */
    jne key_backspace
    mov edx, 27
    jmp store_event
key_backspace:
    cmp edx, 0xff08       /* Backspace */
    jne key_tab
    mov dword ptr [rsi + 188], 8
    mov edx, 8
    jmp store_event
key_tab:
    cmp edx, 0xff09       /* Tab */
    jne key_raw
    mov dword ptr [rsi + 188], 9
    mov edx, 9
    jmp store_event
key_raw:
    movzx edx, byte ptr [rdi + 1]
    jmp store_event
mouse_event:
    mov eax, 2
    cmp byte ptr [rdi + 1], 3
    jne mouse_coords
    mov eax, 3
mouse_coords:
    movsx rdx, word ptr [rdi + 24]
    mov [r14 + 24], rdx
    movsx rdx, word ptr [rdi + 26]
    mov [r14 + 32], rdx
    xor edx, edx
    jmp store_event
paint_event:
    mov eax, 4
    xor edx, edx
    jmp store_event
close_event:
    mov eax, 6
    xor edx, edx
store_event:
    mov [r14], rax
    mov [r14 + 8], rdx
    mov qword ptr [r14 + 16], 0
    mov eax, 48
    jmp done

frame_rect:
fill_rect:
    lea rdi, [rsi + 256]
    mov byte ptr [rdi], 56 /* ChangeGC foreground */
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 4
    mov eax, [rsi + 12]
    mov [rdi + 4], eax
    mov dword ptr [rdi + 8], 4
    mov eax, [rbp + 48]
    mov [rdi + 12], eax
    lea rdx, [rsi + 256]
    mov ecx, 16
    call send_exact
    test eax, eax
    jz fail
    mov byte ptr [rdi], 70 /* PolyFillRectangle; 67 is PolyRectangle */
    cmp dword ptr [rbp], 3
    jne fill_packet
    mov byte ptr [rdi], 67
fill_packet:
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 5
    mov eax, [rsi + 8]
    mov [rdi + 4], eax
    mov eax, [rsi + 12]
    mov [rdi + 8], eax
    mov eax, [rbp + 8]
    mov [rdi + 12], ax
    mov eax, [rbp + 16]
    mov [rdi + 14], ax
    mov eax, [rbp + 24]
    cmp dword ptr [rbp], 3
    je frame_width
    sub eax, [rbp + 8]
frame_width:
    test eax, eax
    jle fail
    cmp dword ptr [rbp], 3
    jne frame_width_ready
    cmp eax, 4096
    ja fail
    dec eax                 /* X11 includes the far edge; FrameRect does not */
frame_width_ready:
    mov [rdi + 16], ax
    mov eax, [rbp + 32]
    cmp dword ptr [rbp], 3
    je frame_height
    sub eax, [rbp + 16]
frame_height:
    test eax, eax
    jle fail
    cmp dword ptr [rbp], 3
    jne frame_height_ready
    cmp eax, 4096
    ja fail
    dec eax
frame_height_ready:
    mov [rdi + 18], ax
    lea rdx, [rsi + 256]
    mov ecx, 20
    call send_exact
    test eax, eax
    jz fail
    jmp success

draw_label:
    lea rdi, [rsi + 256]
    mov byte ptr [rdi], 56
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 4
    mov eax, [rsi + 12]
    mov [rdi + 4], eax
    mov dword ptr [rdi + 8], 4
    mov eax, [rbp + 24]
    mov [rdi + 12], eax
    lea rdx, [rsi + 256]
    mov ecx, 16
    call send_exact
    test eax, eax
    jz fail
    mov r9, [rbp + 40]
    cmp r9, 2560
    ja fail
    cmp r9, 255
    ja draw_label_long
    mov byte ptr [rdi], 76 /* ImageText8 */
    mov [rdi + 1], r9b
    lea eax, [r9 + 19]
    and eax, -4
    shr eax, 2
    mov [rdi + 2], ax
    mov eax, [rsi + 8]
    mov [rdi + 4], eax
    mov eax, [rsi + 12]
    mov [rdi + 8], eax
    /* Packed label corner is x in bits 16..31 and y in bits 0..15. */
    mov eax, [rbp + 8]
    mov [rdi + 14], ax
    mov eax, [rbp + 8]
    shr eax, 16
    mov [rdi + 12], ax
    lea rdx, [rbp + 48]
    lea rdi, [rdi + 16]
    mov rcx, r9
    rep movsb
    mov rsi, [r13]
    mov eax, r9d
    add eax, 19
    and eax, -4
    lea rdx, [rsi + 256]
    mov ecx, eax
    call send_exact
    test eax, eax
    jz fail
    jmp success

draw_label_long:
    /* PolyText8 keeps glyph advances across 254-byte text items. */
    mov byte ptr [rdi], 74
    mov byte ptr [rdi + 1], 0
    mov eax, [rsi + 8]
    mov [rdi + 4], eax
    mov eax, [rsi + 12]
    mov [rdi + 8], eax
    mov eax, [rbp + 8]
    mov [rdi + 14], ax
    shr eax, 16
    mov [rdi + 12], ax
    mov r8, r9
    lea rsi, [rbp + 48]
    lea rdi, [rdi + 16]
long_text_item:
    test r8, r8
    jz long_text_done
    mov rcx, r8
    cmp rcx, 254
    jbe long_text_chunk
    mov ecx, 254
long_text_chunk:
    mov [rdi], cl
    mov byte ptr [rdi + 1], 0
    add rdi, 2
    sub r8, rcx
    rep movsb
    jmp long_text_item
long_text_done:
    mov rsi, [r13]
    lea rdx, [rsi + 256]
    mov r9, rdi
    sub r9, rdx
    mov ecx, r9d
    add ecx, 3
    and ecx, -4
    mov r8d, ecx
    mov eax, ecx
    shr eax, 2
    mov [rdx + 2], ax
    sub ecx, r9d
    xor eax, eax
    rep stosb
    mov ecx, r8d
    call send_exact
    test eax, eax
    jz fail
    jmp success

close_window:
    lea rdi, [rsi + 256]
    mov byte ptr [rdi], 4 /* DestroyWindow */
    mov byte ptr [rdi + 1], 0
    mov word ptr [rdi + 2], 2
    mov eax, [rsi + 8]
    mov [rdi + 4], eax
    lea rdx, [rsi + 256]
    mov ecx, 8
    call send_exact
    mov r8d, eax
    mov eax, 3
    mov edi, ebx
    syscall
    mov rdi, [r13]
    mov qword ptr [r13], 0
    mov eax, 11 /* munmap X11 state after closing the socket */
    mov esi, 32768
    syscall
    test r8d, r8d
    jz fail
    jmp success

/* InternAtom(name) returns the atom ID or zero. Windows are not mapped yet,
 * so no input events can precede the reply on this connection.
 */
intern_atom:
    mov rsi, [r13]
    lea rdi, [rsi + 256]
    mov byte ptr [rdi], 16
    mov byte ptr [rdi + 1], 0
    lea eax, [rcx + 11]
    and eax, -4
    shr eax, 2
    mov [rdi + 2], ax
    mov [rdi + 4], cx
    mov word ptr [rdi + 6], 0
    lea rdi, [rdi + 8]
    mov rsi, rdx
    rep movsb
    mov rsi, [r13]
    movzx ecx, word ptr [rsi + 258]
    shl ecx, 2
    lea rdx, [rsi + 256]
    call send_exact
    test eax, eax
    jz atom_fail
    lea rdx, [rsi + 256]
    mov ecx, 32
    call read_exact
    test eax, eax
    jz atom_fail
    cmp byte ptr [rsi + 256], 1
    jne atom_fail
    mov eax, [rsi + 264]
    ret
atom_fail:
    xor eax, eax
    ret

/* Load a matching MIT-MAGIC-COOKIE-1 from XAUTHORITY or ~/.Xauthority.
 * The Xauthority file is parsed as bounded big-endian records. A missing file
 * leaves the no-auth X11 setup, which is useful for an open local display.
 */
load_cookie:
    mov rdi, [r15]
    lea rdi, [r15 + rdi*8 + 16]
auth_env_next:
    mov rdx, [rdi]
    test rdx, rdx
    jz auth_env_done
    cmp dword ptr [rdx], 0x54554158 /* XAUT */
    jne auth_home
    cmp dword ptr [rdx + 4], 0x49524f48 /* HORI */
    jne auth_home
    cmp word ptr [rdx + 8], 0x5954 /* TY */
    jne auth_home
    cmp byte ptr [rdx + 10], '='
    jne auth_home
    lea rax, [rdx + 11]
    mov [rsi + 104], rax
auth_home:
    cmp dword ptr [rdx], 0x454d4f48 /* HOME */
    jne auth_env_advance
    cmp byte ptr [rdx + 4], '='
    jne auth_env_advance
    lea rax, [rdx + 5]
    mov [rsi + 112], rax
auth_env_advance:
    add rdi, 8
    jmp auth_env_next
auth_env_done:
    mov rdx, [rsi + 104]
    test rdx, rdx
    jnz auth_read_file
    mov rdx, [rsi + 112]
    test rdx, rdx
    jz auth_return
    lea rdi, [rsi + 512]
    xor ecx, ecx
auth_copy_home:
    cmp ecx, 400
    ja auth_return
    mov al, [rdx + rcx]
    test al, al
    jz auth_append_suffix
    mov [rdi + rcx], al
    inc ecx
    jmp auth_copy_home
auth_append_suffix:
    add rdi, rcx
    lea rdx, [rip + home_suffix]
    mov ecx, 13
auth_copy_suffix:
    mov al, [rdx]
    mov [rdi], al
    inc rdi
    inc rdx
    dec ecx
    jnz auth_copy_suffix
    lea rdx, [rsi + 512]
auth_read_file:
    mov eax, 257 /* openat(AT_FDCWD, path, O_RDONLY) */
    mov rdi, -100
    mov rsi, rdx
    xor edx, edx
    xor r10d, r10d
    syscall
    test eax, eax
    js auth_return_restore
    mov rsi, [r13]
    mov [rsi + 36], eax
    mov edi, eax
    lea rsi, [rsi + 1024]
    mov edx, 4096
    xor eax, eax
    syscall
    mov r14d, eax
    mov rsi, [r13]
    mov edi, [rsi + 36]
    mov eax, 3
    syscall
    test r14d, r14d
    jle auth_return
    lea rdi, [rsi + 1024]
    lea r14, [rdi + r14]
auth_record:
    lea rax, [rdi + 4]
    cmp rax, r14
    ja auth_return
    add rdi, 2 /* family */
    movzx ecx, word ptr [rdi]
    rol cx, 8
    add rdi, 2
    lea rax, [rdi + rcx]
    cmp rax, r14
    ja auth_return
    mov rdi, rax /* address */
    lea rax, [rdi + 2]
    cmp rax, r14
    ja auth_return
    movzx ecx, word ptr [rdi]
    rol cx, 8
    add rdi, 2
    lea r11, [rdi + rcx]
    cmp r11, r14
    ja auth_return
    mov dword ptr [rsi + 152], 0
    cmp rcx, [rsi + 120]
    jne auth_skip_number
    lea rdx, [rsi + 83]
    mov r8, rdi
auth_compare_number:
    test ecx, ecx
    jz auth_number_matches
    mov al, [r8]
    cmp al, [rdx]
    jne auth_skip_number
    inc r8
    inc rdx
    dec ecx
    jmp auth_compare_number
auth_number_matches:
    mov dword ptr [rsi + 152], 1
auth_skip_number:
    mov rdi, r11
    lea rax, [rdi + 2]
    cmp rax, r14
    ja auth_return
    movzx ecx, word ptr [rdi]
    rol cx, 8
    add rdi, 2
    lea r11, [rdi + rcx]
    cmp r11, r14
    ja auth_return
    cmp ecx, 18
    jne auth_skip_name
    movabs rax, 0x4947414d2d54494d
    cmp [rdi], rax
    jne auth_skip_name
    movabs rax, 0x45494b4f4f432d43
    cmp [rdi + 8], rax
    jne auth_skip_name
    cmp word ptr [rdi + 16], 0x312d
    je auth_name_done
auth_skip_name:
    mov dword ptr [rsi + 152], 0
auth_name_done:
    mov rdi, r11
    lea rax, [rdi + 2]
    cmp rax, r14
    ja auth_return
    movzx ecx, word ptr [rdi]
    rol cx, 8
    add rdi, 2
    lea r11, [rdi + rcx]
    cmp r11, r14
    ja auth_return
    cmp ecx, 16
    jne auth_next_record
    cmp dword ptr [rsi + 152], 1
    jne auth_next_record
    mov rax, [rdi]
    mov [rsi + 160], rax
    mov rax, [rdi + 8]
    mov [rsi + 168], rax
    mov dword ptr [rsi + 40], 1
    jmp auth_return
auth_next_record:
    mov rdi, r11
    jmp auth_record
auth_return_restore:
    mov rsi, [r13]
auth_return:
    ret

/* Helpers preserve rbp/rsi/rdi/r13/r14/r15 and use rdx,ecx as buffer,length. */
send_exact:
    push rbx
    push r12
    push rdi
    mov r12, rdx
    mov ebx, ecx
send_loop:
    test ebx, ebx
    jz send_ok
    mov eax, 44
    mov edi, [rsi]
    mov rsi, r12
    mov edx, ebx
    mov r10d, 0x4000 /* MSG_NOSIGNAL: report a lost X server as zero */
    xor r8d, r8d
    xor r9d, r9d
    syscall
    mov rsi, [r13]
    test eax, eax
    jle send_bad
    add r12, rax
    sub ebx, eax
    jmp send_loop
send_ok:
    mov eax, 1
    jmp send_return
send_bad:
    xor eax, eax
send_return:
    pop rdi
    pop r12
    pop rbx
    ret

read_exact:
    push rbx
    push r12
    push rdi
    mov r12, rdx
    mov ebx, ecx
read_loop:
    test ebx, ebx
    jz read_ok
    mov eax, 45
    mov edi, [rsi]
    mov rsi, r12
    mov edx, ebx
    xor r10d, r10d
    xor r8d, r8d
    xor r9d, r9d
    syscall
    mov rsi, [r13]
    test eax, eax
    jle read_bad
    add r12, rax
    sub ebx, eax
    jmp read_loop
read_ok:
    mov eax, 1
    jmp read_return
read_bad:
    xor eax, eax
read_return:
    pop rdi
    pop r12
    pop rbx
    ret

success:
    mov eax, 1
    jmp done
fail:
    cmp dword ptr [rbp], 100
    jne fail_zero
    mov rdi, [r13]
    test rdi, rdi
    jz fail_zero
    cmp dword ptr [rdi + 192], 1
    jne fail_zero
    mov ebx, [rdi]
    cmp ebx, 0
    jl fail_unmap
    mov eax, 3
    mov edi, ebx
    syscall
fail_unmap:
    mov rdi, [r13]
    mov qword ptr [r13], 0
    mov eax, 11
    mov esi, 32768
    syscall
fail_zero:
    xor eax, eax
done:
    pop r15
    pop r14
    pop rdi
    pop rsi
    pop rbx
    pop rbp
    ret

socket_path:
    .ascii "/tmp/.X11-unix/X"
cookie_name:
    .ascii "MIT-MAGIC-COOKIE-1"
home_suffix:
    .ascii "/.Xauthority\0"
wm_protocols_name:
    .ascii "WM_PROTOCOLS"
wm_delete_name:
    .ascii "WM_DELETE_WINDOW"
