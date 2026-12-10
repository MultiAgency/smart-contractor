# Endpoint

A route of the Contractor's HTTP interface. Each route that drives the budget's
machine, or answers from it, is an instance, imported with
`import endpoint.* from "./kinds/endpoint"`, and gen checks every instance
against the rules below before it generates anything.

## An endpoint

### An endpoint is a method and a path that drives one step as one sender, or answers without driving any

`does` names the step the route sends and `as` who sends it. A GET only reads:
it drives no step and has no sender, both empty. A POST, PUT, PATCH or DELETE
drives a step, and its sender is empty only where its machine names none. A
POST may instead only answer what its body asks, such as the call an agent
signs, and then it drives no step and has no sender, as a GET.

```quint
import machine.* from "../machine"
type Method = Get | Post | Put | Patch | Delete
type Endpoint = { method: Method, path: str, does: str, as: str, machine: MachineRef }
```

### A POST, PUT, PATCH or DELETE drives a step of its machine or none, and a GET drives none

```quint
pure def wfDrives(e: Endpoint): Set[str] =
  if (e.does == "") Set()
  else if (e.method != Get and e.machine.steps.contains(e.does)) Set()
  else Set(e.does)
```

### An endpoint's sender is one its step's guard admits, or none where it drives no step or its machine names no sender

```quint
pure def wfSenderAdmitted(e: Endpoint): Set[(str, str)] =
  if (e.does == "") (if (e.as == "") Set() else Set((e.does, e.as)))
  else if (e.machine.senders.size() == 0) (if (e.as == "") Set() else Set((e.does, e.as)))
  else if (e.machine.admits.contains((e.does, e.as))) Set()
  else Set((e.does, e.as))
```

### No two endpoints of the project share a method and a path

```quint
pure def wfAllDistinct(es: List[Endpoint]): Set[str] =
  es.indices().filter(i => es.indices().exists(j => i != j and es.nth(i).method == es.nth(j).method and es.nth(i).path == es.nth(j).path)).map(i => es.nth(i).path)
```
