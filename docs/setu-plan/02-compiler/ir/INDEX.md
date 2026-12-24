# SIR instruction set

**Folder:** `02-compiler/ir` | **Documents:** 84

| Document | Title | Summary |
|---|---|---|
| [SIR const](const.md) | SIR const | Loads a compile-time constant. |
| [SIR copy](copy.md) | SIR copy | Copies a value when the target has value semantics. |
| [SIR move](move.md) | SIR move | Moves ownership of a value; the source becomes invalid. |
| [SIR alloc](alloc.md) | SIR alloc | Allocates a value on the heap. |
| [SIR stack_alloc](stack_alloc.md) | SIR stack_alloc | Allocates a value on the stack after escape analysis. |
| [SIR field_get](field_get.md) | SIR field_get | Reads a struct field by index. |
| [SIR field_set](field_set.md) | SIR field_set | Writes a struct field. |
| [SIR tuple_get](tuple_get.md) | SIR tuple_get | Reads a tuple element. |
| [SIR index_get](index_get.md) | SIR index_get | Reads a list element with a bounds check. |
| [SIR index_set](index_set.md) | SIR index_set | Writes a list element with a bounds check. |
| [SIR len](len.md) | SIR len | Returns the length of a list, map or string. |
| [SIR call](call.md) | SIR call | Calls a function or a closure. |
| [SIR call_indirect](call_indirect.md) | SIR call_indirect | Calls through a function pointer or a trait object. |
| [SIR method_call](method_call.md) | SIR method_call | Calls a method on a receiver. |
| [SIR return](return.md) | SIR return | Returns from the current function. |
| [SIR jump](jump.md) | SIR jump | Unconditional branch to a basic block. |
| [SIR branch](branch.md) | SIR branch | Conditional branch on a boolean. |
| [SIR switch_tag](switch_tag.md) | SIR switch_tag | Branches on the tag of an enum value. |
| [SIR switch_val](switch_val.md) | SIR switch_val | Branches on an integer or string value. |
| [SIR phi](phi.md) | SIR phi | Joins values from predecessor blocks. |
| [SIR add](add.md) | SIR add | Integer addition with overflow check in debug builds. |
| [SIR sub](sub.md) | SIR sub | Integer subtraction. |
| [SIR mul](mul.md) | SIR mul | Integer multiplication. |
| [SIR div](div.md) | SIR div | Integer division; division by zero traps. |
| [SIR rem](rem.md) | SIR rem | Remainder; the sign follows the dividend. |
| [SIR fadd](fadd.md) | SIR fadd | Floating point addition. |
| [SIR fdiv](fdiv.md) | SIR fdiv | Floating point division, IEEE semantics. |
| [SIR cmp](cmp.md) | SIR cmp | Comparison returning bool. |
| [SIR eq](eq.md) | SIR eq | Structural equality via the Eq impl. |
| [SIR not](not.md) | SIR not | Boolean negation. |
| [SIR and](and.md) | SIR and | Short-circuit conjunction. |
| [SIR or](or.md) | SIR or | Short-circuit disjunction. |
| [SIR cast_int_float](cast_int_float.md) | SIR cast_int_float | Widening numeric conversion. |
| [SIR cast_float_int](cast_float_int.md) | SIR cast_float_int | Truncating conversion toward zero. |
| [SIR cast_string](cast_string.md) | SIR cast_string | Calls the Display impl for the value. |
| [SIR str_concat](str_concat.md) | SIR str_concat | Concatenates two strings. |
| [SIR str_len](str_len.md) | SIR str_len | Length in bytes of a UTF-8 string. |
| [SIR str_slice](str_slice.md) | SIR str_slice | Byte slice with a bounds check. |
| [SIR list_new](list_new.md) | SIR list_new | Creates an empty list. |
| [SIR list_push](list_push.md) | SIR list_push | Appends an element. |
| [SIR list_pop](list_pop.md) | SIR list_pop | Removes and returns the last element, or none. |
| [SIR list_get](list_get.md) | SIR list_get | Reads an element with a checked index. |
| [SIR list_len](list_len.md) | SIR list_len | Length of a list. |
| [SIR list_iter](list_iter.md) | SIR list_iter | Creates an iterator over a list. |
| [SIR iter_next](iter_next.md) | SIR iter_next | Advances the iterator and returns the next value or none. |
| [SIR map_new](map_new.md) | SIR map_new | Creates an empty map. |
| [SIR map_get](map_get.md) | SIR map_get | Looks up a key. |
| [SIR map_set](map_set.md) | SIR map_set | Inserts or replaces a key. |
| [SIR map_has](map_has.md) | SIR map_has | Membership test for a key. |
| [SIR map_del](map_del.md) | SIR map_del | Removes a key. |
| [SIR set_new](set_new.md) | SIR set_new | Creates an empty set. |
| [SIR set_add](set_add.md) | SIR set_add | Adds a value to a set. |
| [SIR set_has](set_has.md) | SIR set_has | Membership test. |
| [SIR struct_new](struct_new.md) | SIR struct_new | Constructs a struct value. |
| [SIR enum_new](enum_new.md) | SIR enum_new | Constructs an enum value with a payload. |
| [SIR enum_tag](enum_tag.md) | SIR enum_tag | Reads the tag of an enum value. |
| [SIR enum_payload](enum_payload.md) | SIR enum_payload | Reads a payload field after a tag check. |
| [SIR closure_new](closure_new.md) | SIR closure_new | Creates a closure with an explicit capture list. |
| [SIR closure_call](closure_call.md) | SIR closure_call | Calls a closure. |
| [SIR box](box.md) | SIR box | Boxes a value for dynamic dispatch. |
| [SIR unbox](unbox.md) | SIR unbox | Unboxes a dynamic value after a checked cast. |
| [SIR try_start](try_start.md) | SIR try_start | Marks the start of a protected region. |
| [SIR try_end](try_end.md) | SIR try_end | Marks the end of a protected region. |
| [SIR throw](throw.md) | SIR throw | Raises a typed error to the enclosing handler. |
| [SIR catch_tag](catch_tag.md) | SIR catch_tag | Dispatches a caught error by its type tag. |
| [SIR panic](panic.md) | SIR panic | Aborts the process with a message. |
| [SIR assert](assert.md) | SIR assert | Checks a condition in debug builds. |
| [SIR spawn](spawn.md) | SIR spawn | Starts a task and returns its handle. |
| [SIR await](await.md) | SIR await | Waits for a task or a future. |
| [SIR channel_new](channel_new.md) | SIR channel_new | Creates a typed channel. |
| [SIR channel_send](channel_send.md) | SIR channel_send | Sends a value on a channel. |
| [SIR channel_recv](channel_recv.md) | SIR channel_recv | Receives a value, or none when closed. |
| [SIR mutex_lock](mutex_lock.md) | SIR mutex_lock | Acquires a mutex. |
| [SIR mutex_unlock](mutex_unlock.md) | SIR mutex_unlock | Releases a mutex. |
| [SIR atomic_rmw](atomic_rmw.md) | SIR atomic_rmw | Atomic add returning the old value. |
| [SIR effect_op](effect_op.md) | SIR effect_op | Calls an effect operation through the installed handler. |
| [SIR handler_install](handler_install.md) | SIR handler_install | Installs an effect handler for a block. |
| [SIR drop](drop.md) | SIR drop | Runs the destructor of a value. |
| [SIR defer_push](defer_push.md) | SIR defer_push | Schedules a call at block exit. |
| [SIR llm_call](llm_call.md) | SIR llm_call | Calls a model and validates the reply against T. |
| [SIR tool_call](tool_call.md) | SIR tool_call | Calls a bound tool. |
| [SIR handoff](handoff.md) | SIR handoff | Transfers control and a typed payload to another agent. |
| [SIR budget_check](budget_check.md) | SIR budget_check | Checks the remaining budget before an expensive step. |
| [SIR trace_span](trace_span.md) | SIR trace_span | Marks a span for tracing and cost accounting. |

---

[Back to the master index](../../INDEX.md)
