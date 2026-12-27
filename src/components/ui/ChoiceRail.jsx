import { useId } from "react";

export default function ChoiceRail({label,options,name,value,defaultValue,onChange,disabled=false}) {
  const id=useId();
  return <fieldset className="choice-rail" disabled={disabled}>
    <legend>{label}</legend>
    <div className="choice-rail-items">
      {options.map(({id:choice,label:caption,detail,icon:Icon})=><label className="choice-rail-item" key={choice}>
        <input type="radio" name={name??id} value={choice} checked={value===undefined?undefined:value===choice}
          defaultChecked={value===undefined?defaultValue===choice:undefined} onChange={onChange?()=>onChange(choice):undefined}/>
        <span>{Icon&&<Icon size={19} aria-hidden="true"/>}<span><strong>{caption}</strong>{detail&&<small>{detail}</small>}</span></span>
      </label>)}
    </div>
  </fieldset>;
}
