; Scripted window_io for the counter only. Each 112-byte frame contains
; seven command words, a reply word and the six words of the event arena.
; This application writes at most six label bytes. All remaining bytes in
; the full 2608-byte command must continue to be zero.
 (arena tape 1 (record (cursor u64)))
 (fn replay (params) (locals (at u64) (i u64) (op u64) (answer u64)) (returns u64)
  (block
   (assign at (get tape cursor (u64 0)))
   (require (not (lt (len input) (add at (u64 112)))) 30)
   (for 7 i (u64 0) (u64 7) (block
    (require (eq (getword window_command byte (mul i (u64 8)))
     (getword input byte (add at (mul i (u64 8))))) 30)))
   (for 319 i (u64 7) (u64 326) (block
    (require (eq (getword window_command byte (mul i (u64 8))) (u64 0)) 30)))
   (assign op (getword window_command byte (u64 0)))
   (assign answer (getword input byte (add at (u64 56))))
   (copy window_event (u64 0) input (add at (u64 64)) (u64 48))
   (assign at (add at (u64 112)))
   (put tape cursor (u64 0) at)
   (if (or (eq op (u64 102)) (and (eq answer (u64 0)) (not (eq op (u64 101)))))
    (block (require (eq at (len input)) 30)) (block))
   (return answer)))
